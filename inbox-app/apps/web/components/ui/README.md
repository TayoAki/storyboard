# UI kit

Shared components for every screen. See them all, in both themes, at **/kit** (source in `app/kit/_sections/`, which doubles as usage examples).

```tsx
import { Button, Card, Field, Input, PageHeader, useToast } from "@/components/ui";
```

No dependencies: hand-written React and CSS. Do not write one-off buttons, dialogs, tables or colours in a feature; if something general is missing, report it.

## Rules

**Server or client.** These files have no `"use client"` and work in server components: `Icon`, `Button`, `IconButton`, `LinkButton`, `ButtonGroup`, everything in `Feedback.tsx` (Badge, Alert, Spinner, Skeleton, ProgressBar, EmptyState, ErrorState), `Layout.tsx` (Stack, Row, Grow, Grid, Divider, Card, Section, PageHeader, Toolbar, FilterBar) and `Data.tsx` (SimpleTable, DescriptionList, KeyValue, StatCard, Timeline, Pagination, CodeBlock, Kbd, Avatar). Everything else is a client component. A server page can render any of them, but it cannot pass a **function** to a client component: `Table` (cell renderers), `DropdownMenu` (`onSelect`), `Tabs`, `Dialog` and anything with `onClick` must be used from a file that starts with `"use client"`. `Button` itself is server-safe, but an `onClick` is a function, so a clickable button always lives in a client file.

**Styling.** Tokens (colour, spacing, radius, shadow, type, z-index) are CSS variables in `app/globals.css`. Component CSS is in `components/ui/styles/*.css`, one file per group, all classes prefixed `ui-`, loaded once by `app/layout.tsx`. In a feature, lay things out with `Stack`, `Row`, `Grid` and `Card`. When you need a one-off style, use an inline `style` with tokens (`style={{ marginTop: "var(--s-3)" }}`); never hard-code a colour, or dark mode breaks. Two utility classes are fine to use directly: `ui-muted` (small grey text) and `ui-sr-only` (screen-reader-only text).

**Themes.** Light and dark come from the same variables. Dark applies when `<html data-theme="dark">` is set (the toggle saves `"light"`/`"dark"` in `localStorage.theme`) or when the system prefers dark and nothing is saved. Check every screen in both.

**Accessibility.** Every input needs a label: wrap it in `Field`, or pass `aria-label`. `IconButton` requires `label`. Do not show information by colour alone: give a `Badge` text. Do not remove focus rings.

**Phones.** Check at 390px wide. Put long text inside `Grow` (it wraps instead of overflowing). `Row` wraps by default. Tables scroll sideways inside themselves.

**Size.** Files stay under 400 lines (`pnpm check:boundaries` enforces it).

## Recipes

### A page

```tsx
// app/senders/page.tsx (server component)
export default async function SendersPage() {
  const account = await currentAccount();
  if (!account) return null;
  const senders = await listSenders(getDb(), account.id);
  return (
    <>
      <PageHeader title="Senders" description="Who emails you most, and what to do about it." actions={<LinkButton href="/rules">Rules</LinkButton>} />
      <Stack gap={6}>
        <SendersTable senders={senders} /> {/* a "use client" component */}
        <Section title="Recently unsubscribed">…</Section>
      </Stack>
    </>
  );
}
```

Add the screen to `lib/nav.ts` with one line: `{ href: "/senders", label: "Senders", group: "Mail", icon: "users" },`.

### Loading, empty and error states

- **Whole screen loading / failing:** nothing to do. `app/loading.tsx` and `app/error.tsx` cover every route. Add your own `loading.tsx` next to a page only if you want a closer-fitting skeleton.
- **Empty list:** `{rows.length === 0 && <EmptyState icon="filter" title="No rules yet" description="What to do next." action={<Button …/>} />}`. Inside a card or table use `<EmptyState compact … />`.
- **Part of a screen failed:** `<ErrorState message="The list could not be loaded." action={<Button onClick={retry}>Try again</Button>} />`.
- **Client-side loading:** `<Button loading>`, `<Table loading>`, `<Skeleton lines={3} />`, or `<Spinner label="Loading" />`.
- **Something the user should know while staying on the page:** `<Alert tone="warn" title="…">…</Alert>`.

### Calling the API

```tsx
"use client";
const api = useApi(); // { run, busy, error, clearError }
const toast = useToast();

async function archive() {
  const result = await api.run(`/api/senders/${id}/archive`, { method: "POST", body: { all: true } });
  if (result.ok) toast.success("Archived");
  else toast.error("Could not archive", result.error);
}
<Button loading={api.busy} onClick={archive}>Archive all</Button>
```

`run` never throws. It returns `{ ok, data, error }`, stores the error text in `api.error`, and calls `router.refresh()` so server data reloads (pass `refresh: false` to skip). The default method is POST. For a single button that calls one route, `ApiButton` in `components/Buttons.tsx` does all of this, including an optional `confirm`.

### Confirming

```tsx
const confirm = useConfirm();
if (await confirm({ title: `Delete the rule “${name}”?`, message: "Emails it already handled stay as they are.", confirmLabel: "Delete", danger: true })) {
  await api.run(`/api/rules/${id}`, { method: "DELETE" });
}
```

Never use `window.confirm`. With `danger`, focus starts on Cancel.

### Toasts

```tsx
const toast = useToast();
toast.success("Rule saved");
toast.error("Could not save the rule", "Add at least one action.");
toast({ title: "Archived 12 emails", action: { label: "Undo", onClick: undo } });
```

Use a toast for the result of an action. Use an `Alert` for a standing condition, and `Field error` for a problem with one input.

### A form

```tsx
"use client";
const api = useApi();
const [senders, setSenders] = useState<string[]>([]);

<form onSubmit={async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const result = await api.run("/api/things", { body: { name: String(form.get("name")), senders } });
  if (result.ok) toast.success("Saved");
}}>
  <Stack gap={4}>
    <Grid>
      <Field label="Name" required error={nameError}><Input name="name" /></Field>
      <Field label="Type"><Select name="type" options={[{ value: "a", label: "A" }]} /></Field>
    </Grid>
    <Field label="Trusted senders" hint="Press Enter or comma after each."><TagInput value={senders} onChange={setSenders} /></Field>
    <Checkbox name="archive" label="Archive" />
    <FormActions error={api.error}>
      <Button type="submit" variant="primary" loading={api.busy}>Save</Button>
      <Button onClick={onCancel}>Cancel</Button>
    </FormActions>
  </Stack>
</form>
```

- `Button` is `type="button"` by default. The submit button needs `type="submit"`.
- Use `onSubmit`, not `<form action={fn}>`: a form action clears every uncontrolled field when it finishes, even after a failed save.
- `Grid` puts fields side by side and stacks them on phones.
- A `TagInput` with `name` also submits as one comma-separated value, so `FormData` works too.
- See `components/RuleForm.tsx` for a full example.

### A table page

```tsx
"use client";
const columns: Column<Sender>[] = [
  { key: "name", header: "Sender", sortable: true, cell: (row) => <strong>{row.name}</strong> },
  { key: "count", header: "Emails", sortable: true, align: "right" },
  { key: "last", header: "Last email", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.last} dateOnly /> },
];

<Card flush title="Senders" footer={<Pagination page={page} pageCount={pages} onPageChange={setPage} summary={`${total} senders`} />}>
  <Table caption="Senders" columns={columns} rows={senders} rowKey={(row) => row.id}
    defaultSort={{ key: "count", direction: "desc" }}
    empty={<EmptyState compact title="No senders yet" />}
    rowActions={(row) => <Button size="sm" onClick={() => unsubscribe(row)}>Unsubscribe</Button>} />
</Card>
```

Put filters above it in a `FilterBar`. Dates from the server arrive in a client component as strings; `DateTime` and `RelativeTime` accept a `Date`, an ISO string or a number. For a static table in a server component use `SimpleTable`.

## Components

Every component also accepts `className`. Props marked * are required.

### Actions (`Button.tsx`, `Client.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Button` | Any action | `variant` primary / secondary (default) / ghost / danger, `size` sm / md / lg, `icon`, `iconEnd`, `loading`, `block`, `type` (default "button") |
| `IconButton` | A button with only an icon | `icon`*, `label`* (accessible name and hover title), `variant` (default ghost), `size`, `loading` |
| `LinkButton` | A link that looks like a button | `href`*, plus Button's `variant`, `size`, `icon`, `iconEnd`, `block` |
| `ButtonGroup` | Joins buttons into a segmented control | `label`. Mark the chosen button with `aria-pressed` |
| `CopyButton` | Copies text, confirms for 2 seconds | `text`*, `label` (default "Copy") |

```tsx
<Button variant="primary" icon="plus" onClick={add}>New rule</Button>
<IconButton icon="trash" label="Delete rule" variant="danger" onClick={remove} />
<LinkButton href="/rules" iconEnd="arrow-right">Rules</LinkButton>
<ButtonGroup label="Period"><Button aria-pressed={p === "day"} onClick={() => setP("day")}>Day</Button>…</ButtonGroup>
<CopyButton text={webhookUrl} label="Copy link" />
```

One primary button per view. `danger` is for destructive actions; pair it with `useConfirm`.

### Forms (`Field.tsx`, `Inputs.tsx`, `TagInput.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Field` | Label, hint and error for one control; wires `id`, `aria-describedby`, `aria-invalid`, `required` into the kit control inside it | `label`*, `hint`, `error`, `required`, `optional` |
| `Input` | Text input | every `<input>` prop; `type` defaults to "text" |
| `Textarea` | Multi-line text | every `<textarea>` prop; `rows` (default 4) |
| `Select` | The native select, styled | `options` `[{ value, label }]` or `<option>` children, `placeholder` (adds an empty first choice) |
| `NumberInput` | Number with − and + buttons | `min`, `max`, `step`, `value`/`defaultValue`, `onChange` (a normal input change event) |
| `TagInput` | A list of short values as chips (sender lists, labels) | `value` + `onChange(string[])` or `defaultValue`, `name`, `placeholder`, `validate(entry) => message or null`, `max` |
| `SearchInput` | Search box with a clear button | `value` + `onChange(text)` or `defaultValue`, `onSearch(text)` (Enter or clear), `placeholder` |
| `Checkbox`, `Radio`, `Switch` | A control with its own label | `label`*, `hint`, plus native props (`name`, `checked`, `defaultChecked`, `onChange`, `disabled`) |
| `RadioGroup` | One choice from a few | `label`*, `name`*, `options`* `[{ value, label, hint }]`, `value` + `onChange(value)` or `defaultValue`, `inline`, `error` |
| `FormActions` | The row of buttons under a form | `error` (form-level message, announced) |

```tsx
<Field label="Forward to" hint="A fixed address you choose." error={error}><Input type="email" name="to" /></Field>
<Field label="Daily cap"><NumberInput name="cap" defaultValue={20} min={1} max={200} /></Field>
<Field label="From"><TagInput value={from} onChange={setFrom} validate={(v) => (v.includes("@") ? null : "Enter an address or an @domain.")} /></Field>
<SearchInput aria-label="Search senders" value={query} onChange={setQuery} />
<Switch label="Send me a daily digest" checked={on} onChange={(e) => setOn(e.target.checked)} />
<RadioGroup label="Trust" name="trust" value={trust} onChange={setTrust} options={[{ value: "suggest", label: "Suggest only" }]} />
```

`Checkbox`, `Radio`, `Switch` and `RadioGroup` carry their own label: do not wrap them in `Field`. `Switch` is for settings that apply at once; use `Checkbox` inside a form that has a Save button. `TagInput` adds what was typed on Enter, comma or when focus leaves.

### Feedback (`Feedback.tsx`, `Toast.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Badge` (alias `Pill`) | Small status label | `tone` neutral / good / warn / bad / info / accent, `icon`, `dot` |
| `Alert` (alias `Notice`) | A message in the page | `tone` (default info), `title`, `actions`, children |
| `Spinner` | Activity indicator | `size` sm / md / lg, `label` (announced) |
| `Skeleton` | Placeholder while loading | `lines`, or `height` (+ `width`), or `circle` |
| `ProgressBar` | Progress of a long task or a budget | `label`*, `value`, `max` (default 100), `tone`; omit `value` for indeterminate |
| `EmptyState` | Nothing in a list yet | `title`*, `description`, `icon`, `action`, `compact` |
| `ErrorState` | A part of the screen failed | `title`, `message`, `action`, `compact` |
| `useToast()` | Short confirmation after an action | `toast({ title, description, tone, duration, action })`, `toast.success(title, description?)`, `toast.error(…)`, `toast.dismiss(id)` |

```tsx
<Badge tone="warn" icon="clock">Needs approval</Badge>
<Alert tone="bad" title="Could not reach the mailbox" actions={<Button size="sm">Reconnect</Button>}>The connection was refused.</Alert>
<ProgressBar label="Messages checked" value={320} max={500} />
```

The types `Tone` and `ToastTone` are exported. `ToastProvider` and `ConfirmProvider` are already mounted by the shell.

### Overlays (`Dialog.tsx`, `Confirm.tsx`, `Floating.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Dialog` | Modal for a short task | `open`*, `onClose`*, `title`*, `description`, `footer`, `size` sm / md / lg, `dismissible` (default true) |
| `Drawer` | Side panel for details or a longer form | same as Dialog, plus `side` right (default) / left / bottom |
| `useConfirm()` | Ask before a risky action | `await confirm({ title, message, confirmLabel, cancelLabel, danger })` → boolean |
| `ConfirmDialog` | The controlled form of the same | `open`*, `onConfirm`*, `onCancel`*, `busy`, plus the options above |
| `DropdownMenu` | A button that opens a list of actions | `trigger`* (one Button/IconButton), `items`* `[{ label, icon, onSelect, href, danger, disabled, checked } \| { type: "separator" } \| { type: "label", label }]`, `placement`, `label` |
| `Popover` | A small panel anchored to a button | `trigger`*, `label`*, children or `(close) => node`, `placement` |
| `Tooltip` | A hint on hover and focus | `content`*, one child element, `placement` |

```tsx
const edit = useDisclosure();
<Button onClick={edit.onOpen}>Rename</Button>
<Dialog open={edit.open} onClose={edit.onClose} title="Rename rule"
  footer={<><Button onClick={edit.onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
  <Field label="Rule name"><Input defaultValue={name} data-autofocus /></Field>
</Dialog>

<DropdownMenu label="Rule actions" trigger={<IconButton icon="more" label="More" />}
  items={[{ label: "Edit", icon: "edit", onSelect: edit.onOpen }, { type: "separator" }, { label: "Delete", icon: "trash", danger: true, onSelect: remove }]} />
<Tooltip content="Runs on your last 50 emails without changing anything"><Button>Dry run</Button></Tooltip>
```

Dialogs and drawers trap focus, close on Escape or a press on the backdrop, lock page scroll and return focus to the opener. Focus starts on the element marked `data-autofocus`, else the first control. On phones a Dialog becomes a bottom sheet. The content is unmounted while closed, so its state resets on each open. Menus: Enter / Space / ArrowDown open; arrows, Home, End and typing a first letter move; Escape closes. The `trigger` of a menu or popover and the child of a tooltip must be a single kit button or native element (it receives `ref`, `onClick` and aria attributes). Tooltips are hints only and are unreliable on touch screens, so never put essential information in one.

### Layout (`Layout.tsx`, `Tabs.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `PageHeader` | Top of every screen (the only h1) | `title`*, `description`, `actions`, `eyebrow` |
| `Section` | A titled part of a page (h2) | `title`*, `description`, `actions`, `id` |
| `Card` | Bordered panel | `title`, `description`, `actions`, `footer`, `flush` (no body padding), `tone` warn / bad / good, `as` |
| `Stack` | Vertical layout | `gap` 0–7 (default 4), `align`, `as` |
| `Row` | Horizontal layout that wraps | `gap` (default 2), `align` (default center), `justify` start / center / end / between, `nowrap` |
| `Grow` | Child of a Row that takes the remaining width and wraps its text | `style={{ flexBasis: 260 }}` sets when it drops to its own line |
| `Grid` | Equal columns that collapse on narrow screens | `min` (narrowest column in px, default 220), `gap` |
| `Divider` | Horizontal rule | |
| `Toolbar` | Controls above a list | children (left), `end` (right), `label` |
| `FilterBar` | Search and filters above a list | `label` |
| `Tabs` | Switch between panels | `items`* `[{ id, label, content, disabled }]`, `label`*, `value` + `onChange` or `defaultValue` |
| `Collapsible` | Show / hide a block | `title`*, `defaultOpen`, or `open` + `onToggle`, `meta` |
| `Accordion` | A stack of collapsibles | `items`* `[{ id, title, content, meta }]`, `multiple`, `defaultOpen` (ids) |

Gap steps: 1 = 4px, 2 = 8px, 3 = 12px, 4 = 16px, 5 = 24px, 6 = 32px, 7 = 48px.

```tsx
<Card>
  <Row align="start" gap={3}>
    <Grow style={{ flexBasis: 260 }}><strong>{rule.name}</strong><div className="ui-muted">{summary}</div></Grow>
    <Row><Button size="sm">Turn off</Button></Row>
  </Row>
</Card>
<Tabs label="Reply tracking" items={[{ id: "mine", label: "Needs my reply", content: <Mine /> }, { id: "theirs", label: "Waiting on them", content: <Theirs /> }]} />
```

`Stack` stretches its children to full width; wrap a button in a `Row` to keep its natural width. Only the selected tab's content is mounted.

### Data (`Table.tsx`, `Data.tsx`, `Charts.tsx`, `Client.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Table` | Sortable data table (client) | `columns`* `Column<Row>[]`, `rows`*, `rowKey`*, `caption`*, `rowActions(row)`, `loading`, `empty`, `defaultSort`, `sort` + `onSortChange` (server-side sorting), `onRowClick`, `dense` |
| `SimpleTable` | Static table (server-safe) | `caption`*, `columns`* `[{ header, align, width }]`, `rows`* `[{ key, cells: ReactNode[] }]`, `empty`, `dense` |
| `Pagination` | Previous / next | `page`*, `pageCount`*, `onPageChange(page)` (client) or `hrefFor(page)` (server component only), `summary` |
| `DescriptionList` | Terms and values on a detail view | `items`* `[{ term, detail }]`, `layout` rows / stacked |
| `KeyValue` | One inline "label value" pair | `label`*, children |
| `StatCard` | A headline number | `label`*, `value`*, `delta`, `trend` up-good / up-bad / down-good / down-bad / flat, `hint`, `chart` |
| `Timeline`, `TimelineItem` | Events in order | item: `title`*, `time`, `tone`, `icon`, `actions`, children |
| `BarChart` | Amounts per category or day, one series | `data`* `[{ label, value }]`, `label`*, `title`, `height`, `format(value)` |
| `LineChart` | Change over time, 1–4 series | `labels`*, `series`* `[{ name, values }]` (null = gap), `label`*, `title`, `height`, `format` |
| `Sparkline` | Tiny trend line | `values`*, `label`*, `width`, `height` |
| `CodeBlock` (alias `Pre`) | Preformatted text: an email body, JSON | `wrap` (default true), `actions` |
| `Avatar` | Initials for a person or sender | `name`* (a name or an email address), `size` |
| `Kbd` | A keyboard key | children |
| `DateTime` | Date and time in the reader's time zone | `value`* (Date, ISO string or ms), `dateOnly` |
| `RelativeTime` | "5 minutes ago", kept current; full date on hover | `value`* |

```tsx
<Grid min={200}>
  <StatCard label="Emails handled" value="1,284" delta="+12%" trend="up-good" hint="vs last week" chart={<Sparkline values={daily} label="Emails handled, last 14 days" />} />
</Grid>
<LineChart label="Handled and reviewed per day" labels={days} series={[{ name: "Handled", values: handled }, { name: "Needed review", values: reviewed }]} />
<Timeline>
  <TimelineItem title="Archived “Your receipt”" time={<RelativeTime value={at} />} tone="good" icon="check" actions={<Button size="sm">Undo</Button>}>Rule “Receipts”.</TimelineItem>
</Timeline>
<DescriptionList items={[{ term: "Trust level", detail: "Suggest only" }]} />
```

`Table` sorts its own rows by default (numbers, dates and text; empty values last when ascending). A column without `cell` shows `row[key]` as text. Pass `sort` and `onSortChange` together when the server sorts. Charts take their colours from `--series-1` to `--series-4`; a fifth series is ignored on purpose, so group the rest into "Other". Charts have a hover tooltip, arrow-key reading and a hidden data table; pass `format` for money or percentages. `DateTime` and `RelativeTime` show UTC until the page has loaded, then switch to the reader's time zone.

### Icons (`Icon.tsx`)

`<Icon name="check" size={18} label="Done" />`. Without `label` the icon is decorative. `ICON_NAMES` lists every name; the picture of each is on /kit. An unknown name draws a dot instead of failing. Names:

activity, alert, archive, arrow-left, arrow-right, bell, calendar, chart, check, check-circle, chevron-down, chevron-left, chevron-right, chevron-up, clock, close, copy, dot, download, edit, external, eye, filter, flask, grid, help, home, inbox, info, key, link, list, lock, mail, menu, moon, more, plus, refresh, reply, search, send, settings, shield, sort, star, sun, tag, trash, undo, upload, user, users, x-circle, zap.

### Hooks and utilities (`hooks.ts`, `cx.ts`)

| Name | Purpose |
|---|---|
| `useApi()` | `{ run(url, { method, body, refresh }), busy, error, clearError }`. See "Calling the API" |
| `apiRequest(url, { method, body })` | The same request without state or refresh |
| `useDisclosure(initial?)` | `{ open, onOpen, onClose, onToggle, setOpen }` for dialogs and drawers |
| `useHotkeys(keys, options?)` | Page shortcuts: `useHotkeys({ a: approve, r: reject, "mod+k": openSearch, "shift+d": … })`. Off while typing in a field or while a dialog is open, unless `allowInInputs` / `allowInDialogs`; `enabled` turns it off |
| `useConfirm()`, `useToast()` | See above |
| `cx(...parts)` | Joins class names, skipping false and empty values |

### Shell (`Shell.tsx`, `theme.ts`)

`AppShell` is mounted once in `app/layout.tsx`: sidebar on wide screens, top bar with a slide-in menu under 900px, account chip, theme menu, skip link, and the toast and confirm providers. Pages render only their own content, starting with a `PageHeader`; the shell supplies the max width and padding. `NavList`, `ThemeToggle` and `THEME_SCRIPT` are exported for the layout and /kit, not for features.

Navigation comes from `lib/nav.ts`: one line per screen, `{ href, label, group?, icon? }`. Screens without a `group` come first; groups appear in the order they first occur in the file. An item is highlighted when the path equals its `href` or starts with `href + "/"`.
