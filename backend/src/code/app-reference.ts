import {
  ALLOWED_MODULES,
  APP_CURRENCIES,
  APP_FILES,
  APP_SEED_PATH,
  AppFieldSchema,
  BANNED_PATHS,
  EXPRESSION_OPS,
  MAX_COLLECTIONS,
  SAMPLE_RULES,
  SEED_MIN_ROWS,
  SEED_RULES,
  STORE_INSTEAD,
} from '@repo/shared/app';

/**
 * DYNAMIC-SITES-PLAN §20.3, DY1.8: the "How this site's backend works" section, generated from the same rules the code
 * store and the build gate enforce (`@repo/shared/app` agent-rules), so the prompt can't promise what enforcement
 * refuses. Like `kit-reference.ts` for the kit; every example rule here is parsed and checked in
 * `app-reference.test.ts`.
 *
 * Only accounts with the `apps` flag get it (DY0.1): everyone else's prompt stays exactly as it was.
 */

/** Rules written the way the AI should write them, each checked against a sample collection in the test. */
export const RULE_EXAMPLES = [
  { rule: 'true', means: 'anyone' },
  { rule: 'owner', means: 'only the owner (the default when a rule is missing)' },
  { rule: 'active == true', means: 'anyone, but only active records' },
  {
    rule: "active == true && category in ['rings', 'necklaces']",
    means: 'combine with && and ||; lists with in',
  },
  { rule: 'stock > 0', means: 'numbers compare with < <= > >=' },
] as const;

const FIELD_TYPES = AppFieldSchema.options.map((option) => option.shape.type.value);

/** The planner chooses journeys and data boundaries; only the builder needs the complete API reference. */
export function appPlanningReferenceText(): string {
  return [
    'Managed backend planning capabilities:',
    'Public content tables and owner-managed records are available. Selling online is an order request form (a contact form for orders); there is no cart, checkout or online payment.',
    'When the capability notes enable interactive apps: generated React state/forms/handlers, project-scoped magic-link accounts, roles, visitor-owned data, pagination/relations, transactional declarative actions with uniqueness/idempotency, private uploads and authorized live subscriptions.',
    'Plan the data fields, who can read/write each record, and the core workflows. Keep visitor-private data protected. The live app never gets made-up users or activity; the preview has its own isolated users, files and records, filled with test data on a first build so the owner sees it work, and used for multi-user behavior checks.',
    'These services already exist. The builder configures validated app/*.json and interactive pages together, rather than writing servers, SQL, network clients or separate infrastructure. Backend setup (turning on the capabilities, then the data, accounts and actions together) is one milestone; each screen milestone after it is built and ticked on its own.',
    'Never substitute a promotional website for requested app behavior. Capability notes and original requirements remain authoritative; ask about unsupported essential behavior.',
  ].join('\n');
}

/** K1: what the planner knows of an app on sample data: screens and sample rows now, the backend in one step later. */
export function appPlanningSampleText(): string {
  return [
    'App planning (sample data first):',
    "This app's first version runs on sample data: screens on the platform's data hooks plus sample rows (app/seed.json) that make it feel lived in (people, activity, the owner's content), with the app's logic (a like back makes a match, a free slot, a score) done in the screens. Saved data, sign-in and who can see what are set up later in one step by the platform, so never plan backend setup, accounts, access rules or actions as steps.",
    'Plan the screens, what each shows and lets the person do, and the sample data. Never substitute a promotional website for requested app behavior. Capability notes and original requirements remain authoritative; ask about unsupported essential behavior.',
  ].join('\n');
}

/** The data hooks: in every reference to our own database. */
const DATA_REFERENCE = [
  '**Reading data in pages** (from @orngpages/site-kit; records are already filtered by the rules and have public fields only, typed from app/schema.json):',
  "- `const products = useQuery('products', { where: { featured: true }, sort: 'price', limit: 8 })`: a relation field also matches the related record's slug (`where: { category: 'rings' }`); `sort` is `position` (the owner's order, the default), a field, or `-field`.",
  "- `const product = useRecord('products')`: on the record page set in `pages` (`/shop/:slug`).",
  "- `const category = useRelated('categories', product.category)`: a related record, or null.",
  '- `<Price value={product.price} compareAt={product.compareAtPrice} />`: money in the site currency.',
  '- `<Markdown text={product.description} />`: markdown fields, rendered safely.',
  "- Type a record prop as `RecordOf<'products'>`. Never hard-code products in pages: they come from records.",
  '',
];

/** The store's islands, for a project that has one (STORE-REMOVAL-PLAN SX1: no new one does). */
const STORE_REFERENCE = [
  '**Store islands** (when the site has a store; platform code that runs in the browser: place and style them with `className` and the theme, never rebuild them):',
  "- `<ProductOptions product={product} />` on the product page: option pickers, the variant's price and stock, quantity, Add to cart (`addLabel` changes the button text).",
  "- `<AddToCart product={product} />` in every product card, under the card's link to the product page (never inside an `<a>`): one tap adds a product; one with options opens a small picker in the card. `label` changes the text. It's already a styled button from the theme: pass no button classes, and place it with a wrapping `<div>`.",
  "- `<ShopSearch products={products} categories={categories}>{the product grid}</ShopSearch>` on the shop page, around the grid: a search box (name and description) and category links that filter the cards as the buyer types. Every card stays in the page's HTML; never build your own search or category filter.",
  '- `<CartButton />` once in the Layout header: the cart button with its count (`label`, default "Cart"). It opens the cart and checkout in a side panel over the page, and Add to cart opens it too; never build a cart drawer of your own. `drawer={false}` makes it a plain link to the /cart page instead.',
  "- `<Cart />` is the whole body of the `/cart` page, `<Checkout />` of `/checkout`, `<OrderStatus />` of `/order` (the buyer's order from their email link). Put a heading around them, nothing inside.",
  '- Store settings (pickup, delivery, shipping, tax, how buyers pay, pausing orders) are not in files: change them with `update_store_settings`. Orders are never in files or pages.',
  '',
];

/** BUILDER-ENHANCEMENTS EN14: what a store's one-reply first build needs of the backend: the store is already set up by
 * code, so only how pages read its records and place its islands. Apps keep the full reference. */
export function appReferenceStoreText(): string {
  return [
    "## This store's backend",
    "The store is the platform's: its products, categories and settings are already set up, and you never write a backend (no servers, fetch() calls or Stripe clients). Products are records, never typed into pages.",
    '',
    ...DATA_REFERENCE,
    ...STORE_REFERENCE,
  ].join('\n');
}

/**
 * BUILDER-ENHANCEMENTS K1: what an app on sample data needs (its first build, and every turn until "Make it real"):
 * the screens and the hooks, the seed's format, and that the app's logic lives in the screens. No backend reference:
 * code works out `app/schema.json` from the seed and the screens (`code/sample-schema.ts`), and sign-in, saved data
 * and access come later (K3). About a third of the full reference.
 */
export function appReferenceSampleText(): string {
  return [
    "## This app's data (sample data for now)",
    "The app runs on the platform's data hooks, on sample data for now. You write the screens and `app/seed.json`; code works out the data's shape from them, and saved data, sign-in and who sees what are set up later in one step. Never write app/schema.json, app/auth.json, app/actions.json, app/data.json or access rules, and never a backend (no servers, fetch() calls, Firebase, Supabase or Stripe clients).",
    '',
    '**Screens** are site.json pages with `render: "app"` (state, effects, handlers, forms). A detail screen has its own address, like `/chat/:matchId` or `/recipes/:id`, read with `useRouteParams()`.',
    '',
    '**Hooks** (from @orngpages/site-kit):',
    "- `useRecords('tasks', { where: { listId }, sort: '-createdAt', limit: 50 })` returns `{ records, loading, error, hasMore, refresh }`. `where` matches fields exactly (also `id` and `createdBy`); `sort` is a field, `-field` for newest first; at most 100 a page. `loading` is true only before the first answer: after a save the records stay and update in place. `useLiveQuery` is the same and updates as others write.",
    "- `useMutation('tasks')` returns `{ create(values), update(id, values), remove(id), pending, error }`; create and update return the saved record. A refused save throws the server's reason (`error.message`, also `error`): show it to the person, never a made-up \"check your connection\".",
    '- `useAuth()` returns `{ user, loading, signIn(email), signOut() }`; `user.id` is the person signed in. The preview opens signed in as `$me`; signed out, a screen shows the sign-in card.',
    "- Money: whole minor units (cents, 1800 is 18.00) in the site's currency (the Money line under Business). Show it with `<Price value={n} />` or `formatMoney(n)`, never a typed symbol. Split a total with `splitAmount(total, count)` (the shares add up exactly); a balance under 1 is settled.",
    "- Types: `RecordOf<'tasks'>` is a record, `RecordInput<'tasks'>` what create and update take. Every record has `id`, `createdAt`, `updatedAt` and, on people's data, `createdBy` (who added it): the platform sets them, never send them.",
    '',
    "**The app's logic lives in the screens.** No actions or server code: do the app's rules with the hooks where the person acts. A like that finds a like back creates the match; a booking checks the slot is free, then saves; a quiz counts the right answers and saves the score. Every record can be read for now, so each screen shows only what it should (`where: { ownerId: user.id }`, the two people of a match).",
    '',
    `**Sample data (\`${APP_SEED_PATH}\`)**, in the same write as the screens:`,
    `- \`{ "<collection>": [rows] }\`, ${SEED_MIN_ROWS} to 8 rows for each collection a screen lists, fitting this app. Field names are camelCase and the same ones the screens use. Types come from the values: numbers (money in cents), true or false, a date "2026-11-12", a time "10:30", a date-time "2026-11-12T18:20:00Z", lists.`,
    '- `"$key": "ana"` names a row. A person is named by a field on their own row (`"ownerId": "$ana"` on row ana); `"$me"` is whoever views the preview. Elsewhere `"$ana"` is that person\'s id, and `"$anaMatch"` links to the row anaMatch (`"matchId": "$anaMatch"`).',
    "- Make it lived in: others who acted (2 or more like $me, not yet answered; another matched with $me, with a short chat) and some rows of $me's own. Photos: `\"pexels:<subject>\"` (portraits for people). Rows naming a person are people's data and stay in the preview; rows naming nobody that no screen writes are the owner's content.",
  ].join('\n');
}

export function appReferenceText({ store = true }: { store?: boolean } = {}): string {
  const banned = BANNED_PATHS.map(
    ({ message }) => `- ${store ? message : message.replace(`; ${STORE_INSTEAD}`, '')}.`,
  );
  return [
    "## How this site's backend works",
    "This site's backend is the platform's. You never write one: no servers, API routes, SQL, environment files, fetch() calls, or Firebase, Supabase, Express, axios or Stripe clients. The code store and the build refuse them.",
    '',
    `**Data:** \`app/schema.json\` defines up to ${MAX_COLLECTIONS} collections (projects, menus…), each with fields, rules and an optional page per record (\`"pages": { "path": "/projects/:slug", "file": "src/pages/Project.tsx" }\`). Field types: ${FIELD_TYPES.join(', ')}. Every record has \`id\`, \`createdAt\` and \`updatedAt\` built in: never declare them. Mark fields only the owner may see \`"hidden": true\` and personal details \`"personal": true\`. Records themselves are never in files: the owner manages them in the dashboard, and you change them with the records tools. Pages read them with \`useQuery\` / \`useRecord\` from @orngpages/site-kit.`,
    '',
    `**Rules:** each collection has an \`access\` preset (visitor data, below) or \`list\`, \`view\`, \`create\`, \`update\` and \`delete\` rules in a small language (never JavaScript). Content collections are owner-managed, so \`create\`, \`update\` and \`delete\` are always \`"owner"\`. Examples:`,
    ...RULE_EXAMPLES.map((example) => `- \`${example.rule}\`: ${example.means}`),
    "Rules can't use hidden or personal fields. Every change runs access tests; a failing one is reported like a build error.",
    '',
    ...DATA_REFERENCE,
    ...(store ? STORE_REFERENCE : []),
    ...RUNTIME_REFERENCE,
    // J4: the first build writes the whole contract with its screens (capabilities turn on with the save that uses
    // them), so the old "turn on capabilities first, screens one step per write" contradicted it.
    '**Efficient setup:** the managed backend already exists. Write app/schema.json, app/auth.json and app/actions.json together with the screens that use them, never one call per collection, and never server or database infrastructure. A page needs its site.json entry and its file in the same call. Use the smallest secure schema and workflows that implement the requested behaviors.',
    '**Sample content and adding more:**',
    ...SAMPLE_RULES.map((rule) => `- ${rule}`),
    // BUILDER-ENHANCEMENTS J4: an app's sample people and activity, loaded into the preview by code.
    '**Sample data for an app (`app/seed.json`):**',
    ...SEED_RULES.map((rule) => `- ${rule}`),
    '',
    `**Settings:** \`app/settings.json\` holds the currency (${APP_CURRENCIES.join(', ')}) and the timezone (an IANA name like America/New_York). Money fields are whole cents.`,
    '',
    `**Files you may write:** site.json, theme.json, ${APP_FILES.filter((path) => path !== 'app/ai.json').join(', ')}, code, CSS and JSON under src/, and notes (.md). Imports: ${ALLOWED_MODULES.filter((name) => !name.includes('/jsx')).join(', ')} and the site's own files. Never:`,
    ...banned,
    '',
    '**When the owner asks for an outside backend** ("connect Firebase", "add an API", "use Supabase"): use the platform\'s built-in way (collections, accounts, forms) or say plainly that it isn\'t possible yet and ask before substituting a supported alternative. Never half-build one.',
  ].join('\n');
}

/** Exported for the build's fix hints (`build-hints.ts`), which quote the line a refused write got wrong. */
export const RUNTIME_REFERENCE = [
  '**Interactive apps (only when the capability notes enable them):**',
  'Set render:"app" on site.json pages for state, effects, handlers and forms. Routes can include /tasks/:id, read with useRouteParams(). access:"signed-in" or a role array protects a page; backend permissions independently protect data.',
  'app/auth.json: {"version":1,"signup":"open","roles":["member","staff"],"defaultRole":"member"}. Sign-in is by an emailed link (it confirms the email). The owner sets "signup" and "previewSignIn" in Cloud → Users: keep their values when you rewrite the file. Kit: <SignIn />, <AccountSettings />, useAuth() returning user/loading/error/signIn(email)/signOut()/deleteAccount(). Visitor users are never owners.',
  "useRecords('tasks',{where:{createdBy:user.id},limit:25,offset:0,sort:'-createdAt'}) returns {records,loading,error,hasMore,refresh}; loading is true only before the first answer (records stay and update in place after saves): show a skeleton only then. At most 100 a page (page with offset). useMutation('tasks') returns {create(values),update(id,values),remove(id),pending,error}; values may hold plain strings for select fields. A refused save or run throws the server's reason (error.message, also `error`): show it, not a made-up \"check your connection\". useLiveQuery is useRecords plus authorized live updates. Keep existing synchronous useQuery for static content.",
  'Types: import type { RecordOf, RecordInput } from \'@orngpages/site-kit\'; RecordOf<\'tasks\'> is a record, RecordInput<\'tasks\'> what create/update accept. The generated interface names in build errors (Tasks, Profiles) can\'t be imported. A list of photos is a field {"type":"images"} (URLs, upload URLs included); a free list (interests, tags) is {"type":"json"} with no schema.',
  'Visitor records: kind:"user-data" and an "access" preset on the collection; code writes its rules. "public": anyone reads, signed-in visitors add and edit their own. "members": signed-in visitors read, add and edit their own. "own": each reads and edits only their own. "participants:aId,bId": only the people named read and edit it, and nobody adds one for others; each field is createdBy, a text field holding a user id, a relation, or <collection>Id of a collection with participants (messages: "participants:matchId"). "owner": the default. {"read":"public","write":"members"} sets the sides apart. Point at people by user id: user.id, or record.createdBy (built in on members, own and participants data; the platform sets it).',
  "Hand rules only for what presets can't say; one wins over the preset for its operation: signedIn, auth.id, role('staff'), data.field (new values), changed('field'), exists('matches','id',matchId,'aId',auth.id). Optional field read/write rules narrow permissions; hidden fields never leave the server. Personal fields require an authenticated explicit field read rule.",
  'unique:[["fromId","toId"]] blocks duplicates. An action\'s query steps see every record (a like back, a clash); its result shows only what the caller may read. Its writes skip rules the collection grants it, and only it adds there: actionAccess:{create:["accept"]}. Assert first.',
  'app/actions.json: {"version":1,"actions":{"addTask":{"input":{"title":"string"},"roles":["member"],"steps":{"save":{"op":"create","collection":"tasks","value":{"title":{"$ref":"input.title"}},"as":"task"}},"run":["save"],"result":{"$ref":"task"}}}}. useAction(\'addTask\').run({title:\'New task\'}, optionalIdempotencyKey) runs transactionally. Reuse the same key for retries.',
  `Action steps: query(collection,where), assert(value,message), set(value,as), create/update/delete(collection,value,id), if(value,then:[step names],otherwise:[step names]), each(value,then:[step names], item via $ref:item). A step's result is read by its as. Expressions: {$ref:'input.title'}, {$ref:'auth.id'} (the caller, never "$me"), {$op:'eq',args:[...]}; ops ${EXPRESSION_OPS.join('/')} (no others). At most 100 steps; each at most 50 items.`,
  "useUpload().upload(file,{collection:'tasks',recordId:task.id}) returns {id,url}. Binding optional. Max 1 MB; PNG/JPEG/WebP/GIF/PDF/text. The uploader or a caller authorized to view the bound record can download through the same-origin URL. Save the returned URL in an images, url or text field.",
  'Preview uses separate users, records and files. The owner\'s content (content collections: products, a menu) is one set, shown in the preview too. Visitor data (user-data collections) is separate: records you add to it with add_records go to the preview\'s test data (env defaults to preview), where the owner tests; use env:"live" only when the owner asks for real data on the published app. After building, test the core flows with verify_project: 1 to 4 short journeys written from your own labels and texts (fill "First name", click "Save profile", text "Profile saved", reload, text again). Use a second actor where another member must see the result (a match, a message) and absent for data they must not see. A failure names the step, the API answer and the page text: fix the app, then rerun. A screenshot or a successful render is not a test.',
];

/**
 * AI-KEYS-PLAN AK8.2: AI inside the app (the ai capability), only for a project with AI on or a message asking for AI,
 * so nobody else's prompt grows. Works on sample data too (real calls in the preview).
 */
export const AI_REFERENCE = [
  'app/ai.json: {"version":1,"tasks":{"describePhoto":{"instructions":"Write a two-sentence description of the item in the photo for a shop listing. Plain, warm, no prices.","input":{"image":true,"text":{"maxChars":300}},"output":{"fields":{"title":"string","description":"string","tags":"string[]"}},"access":"everyone","perVisitorPerDay":20}}}. Inputs: text (maxChars), image (one photo), history (the chat so far, for chat-like tasks). output "text" or fields of string, number, boolean, string[]. access "everyone", "signed-in" or {"roles":[...]} (signed-in needs app/auth.json). The instructions stay on the server; visitors only fill in the inputs, so write each task for one job, never "answer anything".',
  "useAI('describePhoto') returns {run, pending, error, result}; await run({ image: file, text }) resolves to the text or the fields. image takes a File from an <input type=\"file\" accept=\"image/*\"> (the kit shrinks it) or a data: URL; history is [{role:'user'|'assistant', text}]. A refusal (daily limit, no credits, busy) throws a plain message: show error. Show pending while it runs. Never an AI SDK, fetch or key in code.",
];

export function appAiReferenceText(): string {
  return ["## AI in this app (the ai capability, on the owner's credits)", ...AI_REFERENCE].join(
    '\n',
  );
}
