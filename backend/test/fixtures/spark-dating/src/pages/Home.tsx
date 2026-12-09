import { useEffect, useState } from 'react';
import {
  SignIn,
  useAuth,
  useRecords,
  useLiveQuery,
  useMutation,
  useAction,
  useUpload,
} from '@orngpages/site-kit';

const interests = [
  'Travel',
  'Music',
  'Cooking',
  'Fitness',
  'Art',
  'Movies',
  'Books',
  'Outdoors',
  'Coffee',
  'Tech',
  'Dancing',
  'Photography',
] as const;
function Avatar({ person, large = false }) {
  return (
    <div className={large ? 'avatar avatar-large' : 'avatar'}>
      {person?.photo ? (
        <img src={person.photo} alt={person.name} />
      ) : (
        <span>{person?.name?.slice(0, 1) || '♡'}</span>
      )}
    </div>
  );
}
function ProfileEditor({ user, profile }) {
  const mutation = useMutation('profiles');
  const upload = useUpload();
  const [form, setForm] = useState({
    name: '',
    age: 25,
    city: '',
    bio: '',
    interests: [] as (typeof interests)[number][],
  });
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (profile)
      setForm({
        name: profile.name,
        age: profile.age,
        city: profile.city,
        bio: profile.bio || '',
        interests: profile.interests || [],
      });
  }, [profile?.id]);
  const save = async (event) => {
    event.preventDefault();
    setNotice('');
    try {
      const values = { ...form, ownerId: user.id };
      if (profile) await mutation.update(profile.id, values);
      else await mutation.create(values);
      setNotice('Profile saved. You’re ready to discover.');
    } catch {
      /* The mutation exposes its error below. */
    }
  };
  const photo = async (event) => {
    const file = event.target.files?.[0];
    if (!file || !profile) return;
    try {
      const saved = await upload.upload(file, { collection: 'profiles', recordId: profile.id });
      await mutation.update(profile.id, { ownerId: user.id, photo: saved.url });
      setNotice('Profile photo updated.');
    } catch {
      /* Upload errors are displayed below. */
    }
  };
  return (
    <section className="panel profile-panel" data-section-id="profile-editor">
      <div className="eyebrow">YOUR INTRODUCTION</div>
      <h1>Show up as yourself.</h1>
      <p className="muted">A few good details are the start of something great.</p>
      <div className="photo-edit">
        <Avatar person={profile} />
        {profile ? (
          <label className="secondary">
            Change photo
            <input
              aria-label="Profile photo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => void photo(event)}
              disabled={upload.pending}
            />
          </label>
        ) : (
          <p className="muted">Save your profile first to upload a photo.</p>
        )}
      </div>
      <form className="profile-form" onSubmit={(event) => void save(event)}>
        <div className="form-row">
          <label>
            Name
            <input
              required
              maxLength={60}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            Age
            <input
              required
              type="number"
              min={18}
              max={99}
              value={form.age}
              onChange={(e) => setForm({ ...form, age: Number(e.target.value) })}
            />
          </label>
        </div>
        <label>
          City
          <input
            required
            maxLength={60}
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            placeholder="Where do you call home?"
          />
        </label>
        <label>
          About you
          <textarea
            maxLength={500}
            value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })}
            placeholder="Your Sunday ritual, favourite little things…"
            rows={3}
          />
        </label>
        <fieldset>
          <legend>Your interests</legend>
          <div className="interest-options">
            {interests.map((item) => (
              <label
                key={item}
                className={form.interests.includes(item) ? 'chip selected' : 'chip'}
              >
                <input
                  type="checkbox"
                  checked={form.interests.includes(item)}
                  onChange={() =>
                    setForm({
                      ...form,
                      interests: form.interests.includes(item)
                        ? form.interests.filter((i) => i !== item)
                        : [...form.interests, item],
                    })
                  }
                />
                {item}
              </label>
            ))}
          </div>
        </fieldset>
        <button className="primary" disabled={mutation.pending || upload.pending}>
          Save profile
        </button>
        {notice && (
          <p role="status" className="success">
            {notice}
          </p>
        )}
        {(mutation.error || upload.error) && <p role="alert">{mutation.error || upload.error}</p>}
      </form>
    </section>
  );
}
function Conversation({ match, user, person, back }) {
  const messages = useLiveQuery('messages', {
    where: { matchId: match.id },
    sort: 'createdAt',
    limit: 100,
  });
  const action = useAction('sendMessage');
  const [body, setBody] = useState('');
  const send = async (event) => {
    event.preventDefault();
    if (!body.trim()) return;
    try {
      await action.run({ matchId: match.id, body: body.trim() });
      setBody('');
    } catch {
      /* Shown below. */
    }
  };
  return (
    <section className="panel conversation" data-section-id="conversation">
      <div className="conversation-heading">
        <button className="text-button" onClick={back}>
          ← Matches
        </button>
        <Avatar person={person} />
        <div>
          <h2>{person?.name || 'Your match'}</h2>
          <p className="muted">A conversation just for the two of you</p>
        </div>
      </div>
      <div className="message-list" aria-label="Messages" aria-live="polite">
        {messages.loading && <p>Loading conversation…</p>}
        {!messages.loading && !messages.records.length && (
          <div className="empty">
            <span>✦</span>
            <h2>A hello goes a long way.</h2>
            <p>Break the ice and see where it takes you.</p>
          </div>
        )}
        {messages.records.map((message) => (
          <div
            className={message.senderId === user.id ? 'message mine' : 'message'}
            key={message.id}
          >
            {message.body}
          </div>
        ))}
      </div>
      <form className="message-form" onSubmit={(event) => void send(event)}>
        <label className="sr-only" htmlFor="message">
          Message
        </label>
        <input
          id="message"
          value={body}
          maxLength={500}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Say something lovely…"
          autoComplete="off"
        />
        <button className="primary" disabled={action.pending || !body.trim()}>
          Send
        </button>
      </form>
      {(messages.error || action.error) && <p role="alert">{messages.error || action.error}</p>}
    </section>
  );
}
function MemberApp({ user, signOut }) {
  const profiles = useLiveQuery('profiles', { limit: 100 });
  const [profilesReady, setProfilesReady] = useState(false);
  useEffect(() => {
    if (!profiles.loading) setProfilesReady(true);
  }, [profiles.loading]);
  const likes = useRecords('likes', { limit: 100 });
  const matches = useLiveQuery('matches', { limit: 100 });
  const like = useAction('likeProfile');
  const [tab, setTab] = useState('discover');
  const [passed, setPassed] = useState<string[]>([]);
  const [conversationId, setConversationId] = useState('');
  const own = profiles.records.find((p) => p.ownerId === user.id);
  const shared = (person) => (person.interests || []).filter((i) => own?.interests?.includes(i));
  const candidates = profiles.records
    .filter(
      (p) =>
        p.ownerId !== user.id &&
        !passed.includes(p.id) &&
        !likes.records.some((l) => l.toId === p.ownerId),
    )
    // oxlint-disable-next-line unicorn/no-array-sort -- This filtered array is local; generated sites target ES2022.
    .sort((a, b) => shared(b).length - shared(a).length);
  const person = candidates[0];
  const activeMatch = matches.records.find((m) => m.id === conversationId);
  const sendLike = async () => {
    if (!person) return;
    try {
      await like.run({ targetId: person.ownerId });
    } catch {
      /* Shown below. */
    }
  };
  return (
    <>
      <header className="app-header">
        <a className="brand" href="/">
          spark<span>♥</span>
        </a>
        <nav aria-label="App navigation">
          {[
            ['discover', 'Discover'],
            ['matches', 'Matches'],
            ['profile', 'My profile'],
          ].map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? 'nav-active' : ''}
              onClick={() => {
                setTab(id);
                setConversationId('');
              }}
            >
              {label}
              {id === 'matches' && matches.records.length > 0 && (
                <span className="count">{matches.records.length}</span>
              )}
            </button>
          ))}
        </nav>
        <button className="text-button sign-out" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <main className="workspace">
        <div className="workspace-main">
          {!profilesReady ? (
            <section className="panel">
              <p role="status">Finding your space…</p>
            </section>
          ) : tab === 'profile' || !own ? (
            <ProfileEditor user={user} profile={own} />
          ) : tab === 'matches' ? (
            activeMatch ? (
              <Conversation
                match={activeMatch}
                user={user}
                person={profiles.records.find(
                  (p) =>
                    p.ownerId ===
                    (activeMatch.userA === user.id ? activeMatch.userB : activeMatch.userA),
                )}
                back={() => setConversationId('')}
              />
            ) : (
              <section className="panel" data-section-id="matches">
                <div className="eyebrow">WHEN THE FEELING IS MUTUAL</div>
                <h1>Your connections.</h1>
                <p className="muted">Two likes. A little spark. Your conversation starts here.</p>
                {matches.records.length ? (
                  <div className="matches-list">
                    {matches.records.map((match) => {
                      const other = profiles.records.find(
                        (p) => p.ownerId === (match.userA === user.id ? match.userB : match.userA),
                      );
                      return (
                        <button
                          key={match.id}
                          className="match-row"
                          onClick={() => setConversationId(match.id)}
                        >
                          <Avatar person={other} />
                          <span>
                            <strong>{other?.name || 'Your match'}</strong>
                            <small>Start a conversation</small>
                          </span>
                          <span>↗</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty">
                    <span>♡</span>
                    <h2>Your next hello is out there.</h2>
                    <p>
                      Like someone in Discover. When they like you back, you’ll see each other here.
                    </p>
                    <button className="secondary" onClick={() => setTab('discover')}>
                      Back to Discover
                    </button>
                  </div>
                )}
              </section>
            )
          ) : (
            <section data-section-id="discover">
              <div className="eyebrow">A LITTLE CURIOSITY. A REAL CONNECTION.</div>
              <h1>
                Someone worth
                <br />
                <em>getting to know.</em>
              </h1>
              <div className="discover-meta">
                <p className="muted">Make room for a little unexpected.</p>
                <span className="chip">{candidates.length} to discover</span>
              </div>
              {person ? (
                <article className="profile-card">
                  <div className="profile-visual">
                    <Avatar person={person} large />
                    <div className="profile-caption">
                      <span className="chip">
                        {shared(person).length
                          ? `${shared(person).length} shared interests`
                          : 'A new perspective'}
                      </span>
                      <h2>
                        {person.name}, {person.age}
                      </h2>
                      <p>⌖ {person.city}</p>
                    </div>
                  </div>
                  <div className="card-copy">
                    <p>{person.bio || 'Sometimes the best stories start with a hello.'}</p>
                    <div className="interest-options">
                      {(person.interests || []).map((item) => (
                        <span
                          className={shared(person).includes(item) ? 'chip selected' : 'chip'}
                          key={item}
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                    <div className="card-actions">
                      <button
                        className="pass-button"
                        aria-label={`Pass on ${person.name}`}
                        onClick={() => setPassed([...passed, person.id])}
                      >
                        ✕<span>Pass</span>
                      </button>
                      <button
                        className="like-button"
                        disabled={like.pending}
                        aria-label={`Like ${person.name}`}
                        onClick={() => void sendLike()}
                      >
                        ♥<span>Like</span>
                      </button>
                    </div>
                  </div>
                </article>
              ) : (
                <div className="panel empty">
                  <span>✦</span>
                  <h2>You’re all caught up.</h2>
                  <p>
                    New connections begin with real people. Invite someone to join Spark, or come
                    back as the community grows.
                  </p>
                  <button className="secondary" onClick={() => setTab('matches')}>
                    See your matches
                  </button>
                </div>
              )}
              {like.error && <p role="alert">{like.error}</p>}
            </section>
          )}
          {(profiles.error || likes.error || matches.error) && (
            <p role="alert">{profiles.error || likes.error || matches.error}</p>
          )}
        </div>
        <aside className="side-note">
          <div className="note-icon">✦</div>
          <div className="eyebrow">GOOD THINGS TAKE A HELLO</div>
          <h2>
            Less scrolling.
            <br />
            More <em>connection.</em>
          </h2>
          <p>
            A shared interest is a starting point. A thoughtful message is where it gets
            interesting.
          </p>
          <div className="note-line" />
          <strong>A little reminder</strong>
          <p>Be kind. Stay curious. Share personal details only when you feel ready.</p>
          <span className="small-brand">spark / made for real people</span>
        </aside>
      </main>
    </>
  );
}
export default function Home() {
  const auth = useAuth();
  if (auth.loading)
    return (
      <main className="welcome">
        <a className="brand" href="/">
          spark<span>♥</span>
        </a>
        <p role="status">Opening your space…</p>
      </main>
    );
  if (auth.user) return <MemberApp user={auth.user} signOut={auth.signOut} />;
  return (
    <main className="welcome" data-section-id="welcome">
      <a className="brand" href="/">
        spark<span>♥</span>
      </a>
      <div className="welcome-grid">
        <section>
          <div className="eyebrow">REAL PEOPLE. REAL POSSIBILITY.</div>
          <h1>
            A little spark.
            <br />
            <em>A whole new story.</em>
          </h1>
          <p className="welcome-copy">
            Your space to meet someone worth getting to know. Create your profile, find shared
            interests, and start a conversation when the feeling is mutual.
          </p>
          <div className="welcome-art" aria-hidden="true">
            <span>♡</span>
            <span>✦</span>
            <span>♡</span>
          </div>
          <p className="welcome-footnote">Come as you are. See where it goes.</p>
        </section>
        <div className="signin-card">
          <span className="chip">YOUR NEXT CHAPTER</span>
          <SignIn title="Make yourself at home." />
          <p className="muted">
            New here? Your account is created when you sign in. Spark is for adults aged 18 and
            over.
          </p>
          {auth.error && <p role="alert">We couldn’t connect to the app. Please reload.</p>}
        </div>
      </div>
    </main>
  );
}
