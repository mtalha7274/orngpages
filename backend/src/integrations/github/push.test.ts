import { describe, expect, it } from 'vitest';
import { commitMessage, VERSION_TRAILER } from './commit-message';
import { classifyPushError, GitHubPushError } from './errors';
import { FakeGitHub, FakeRequestError } from './fake-github.test-helper';
import { gitBlobSha, type PushInput, pushTree } from './push';

function input(
  github: FakeGitHub,
  files: Record<string, string | Uint8Array>,
  last: string[] = [],
): PushInput {
  return {
    request: github.request,
    owner: 'acme',
    repo: 'site',
    branch: 'main',
    files: new Map(Object.entries(files)),
    lastPushedPaths: last,
    message: 'Change the hero',
  };
}

const text = (github: FakeGitHub, path: string) => github.filesAt('main').get(path);
const sha = (content: string) => gitBlobSha(Buffer.from(content));

const notFound: PushInput['request'] = () => Promise.reject(new FakeRequestError(404, 'Not Found'));

describe('pushTree (CE5.4)', () => {
  it('starts an empty repo, then pushes every file', async () => {
    const github = new FakeGitHub();
    const result = await pushTree(input(github, { 'README.md': '# Hi', 'src/App.tsx': 'app' }));
    expect(result.kind).toBe('pushed');
    expect(github.count('PUT /repos/{owner}/{repo}/contents/{path}')).toBe(1);
    expect(text(github, 'README.md')).toBe(sha('# Hi'));
    expect(text(github, 'src/App.tsx')).toBe(sha('app'));
    expect(result.paths).toEqual(['README.md', 'src/App.tsx']);
  });

  it('keeps files we never wrote and adds a commit on top of the head', async () => {
    const github = new FakeGitHub();
    const head = github.seed('main', { CNAME: 'example.com', 'src/App.tsx': 'old' });
    const result = await pushTree(input(github, { 'src/App.tsx': 'new' }, ['src/App.tsx']));
    expect(result.kind).toBe('pushed');
    expect(github.commits.get(result.commitSha!)!.parents).toEqual([head]);
    expect(text(github, 'CNAME')).toBe(sha('example.com'));
    expect(text(github, 'src/App.tsx')).toBe(sha('new'));
  });

  it('makes no commit when nothing changed', async () => {
    const github = new FakeGitHub();
    const head = github.seed('main', { 'src/App.tsx': 'same' });
    const result = await pushTree(input(github, { 'src/App.tsx': 'same' }, ['src/App.tsx']));
    expect(result).toEqual({ kind: 'unchanged', commitSha: head, paths: ['src/App.tsx'] });
    expect(github.count('POST /repos/{owner}/{repo}/git/commits')).toBe(0);
  });

  it('deletes only paths our last push wrote that are gone (sha: null)', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'src/Old.tsx': 'old', 'src/App.tsx': 'app', 'notes.md': 'mine' });
    await pushTree(input(github, { 'src/App.tsx': 'app2' }, ['src/App.tsx', 'src/Old.tsx']));
    const tree = github.calls.find(
      (call) => call.route === 'POST /repos/{owner}/{repo}/git/trees',
    )!;
    expect(tree.params.tree).toContainEqual(
      expect.objectContaining({ path: 'src/Old.tsx', sha: null }),
    );
    expect(github.filesAt('main').has('src/Old.tsx')).toBe(false);
    expect(text(github, 'notes.md')).toBe(sha('mine'));
  });

  it('never writes or deletes under .github/', async () => {
    const github = new FakeGitHub();
    github.seed('main', { '.github/workflows/deploy.yml': 'deploy', 'a.txt': 'a' });
    const result = await pushTree(
      input(github, { '.github/workflows/deploy.yml': 'evil', 'a.txt': 'b' }, [
        '.github/workflows/deploy.yml',
        'a.txt',
      ]),
    );
    const tree = github.calls.find(
      (call) => call.route === 'POST /repos/{owner}/{repo}/git/trees',
    )!;
    expect(
      (tree.params.tree as { path: string }[]).some((entry) => entry.path.startsWith('.github')),
    ).toBe(false);
    expect(text(github, '.github/workflows/deploy.yml')).toBe(sha('deploy'));
    expect(result.paths).toEqual(['a.txt']);
  });

  it('uploads only images GitHub does not have yet', async () => {
    const github = new FakeGitHub();
    const logo = new Uint8Array([1, 2, 3]);
    github.seed('main', { 'a.txt': 'a' });
    await pushTree(input(github, { 'public/images/logo.png': logo, 'a.txt': 'b' }));
    expect(github.count('POST /repos/{owner}/{repo}/git/blobs')).toBe(1);
    await pushTree(
      input(github, {
        'public/images/logo.png': logo,
        'public/images/copy.png': logo,
        'a.txt': 'c',
      }),
    );
    expect(github.count('POST /repos/{owner}/{repo}/git/blobs')).toBe(1);
  });

  it('rereads and retries once when the branch moved meanwhile, without force', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'a.txt': 'a' });
    github.beforePatch = () => github.commit('main', new Map([['owner.txt', sha('x')]]), 'theirs');
    const result = await pushTree(input(github, { 'a.txt': 'b' }, ['a.txt']));
    expect(result.kind).toBe('pushed');
    expect(github.count('PATCH /repos/{owner}/{repo}/git/refs/{ref}')).toBe(2);
    expect(text(github, 'a.txt')).toBe(sha('b'));
    expect(
      github.calls
        .filter((call) => call.route === 'PATCH /repos/{owner}/{repo}/git/refs/{ref}')
        .every((call) => call.params.force === false),
    ).toBe(true);
  });

  it('gives up after one retry when the branch keeps moving', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'a.txt': 'a' });
    const move = () => {
      github.commit('main', new Map([['x', sha(String(Math.random()))]]), 'theirs');
      github.beforePatch = move;
    };
    github.beforePatch = move;
    await expect(pushTree(input(github, { 'a.txt': 'b' }))).rejects.toMatchObject({ status: 422 });
    expect(github.count('PATCH /repos/{owner}/{repo}/git/refs/{ref}')).toBe(2);
  });

  it('reports a protected branch in plain words', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'a.txt': 'a' });
    github.protectedBranches.add('main');
    const failure = await pushTree(input(github, { 'a.txt': 'b' })).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(GitHubPushError);
    expect(classifyPushError(failure)).toBe('branch_protected');
  });

  it('classifies a 404 (repo gone or app uninstalled) as not reachable', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'a.txt': 'a' });
    const failure = await pushTree({ ...input(github, { 'a.txt': 'b' }), request: notFound }).catch(
      (error: unknown) => error,
    );
    expect(classifyPushError(failure)).toBe('repo_removed');
  });

  it('names the file push protection refused as a secret, not retried (GC7.1)', async () => {
    const github = new FakeGitHub();
    github.seed('main', { 'a.txt': 'a' });
    const request: PushInput['request'] = (route, params) =>
      route === 'POST /repos/{owner}/{repo}/git/blobs'
        ? Promise.reject(new FakeRequestError(409, 'Secret detected in content.'))
        : github.request(route, params);
    const image = new Uint8Array([1, 2, 3]);
    const failure = await pushTree({
      ...input(github, { 'a.txt': 'b', 'public/key.bin': image }),
      request,
    }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'secret_blocked', file: 'public/key.bin' });
    expect(classifyPushError(failure)).toBe('secret_blocked');
  });

  it('a ruleset refusal is a protected branch (GC7.3)', () => {
    expect(classifyPushError(new FakeRequestError(422, 'Repository rule violations found'))).toBe(
      'branch_protected',
    );
  });
});

describe('commitMessage (CE5.5)', () => {
  it('uses one summary, or lists several, with the version trailer', () => {
    expect(commitMessage(['Change the hero'], 'v1')).toBe(
      `Change the hero\n\n${VERSION_TRAILER}: v1`,
    );
    const many = commitMessage(['One', 'Two'], 'v2');
    expect(many.split('\n')[0]).toMatch(/^2 changes from /);
    expect(many).toContain('- One\n- Two');
    expect(VERSION_TRAILER).toMatch(/-Version$/);
  });
});
