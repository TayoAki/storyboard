# UI kit

Shared components for every screen. See them all, in both themes, at **/kit** (source in `app/kit/_sections/`, which doubles as usage examples). `/kit` is a developer page: in production it is left out of the navigation and shows the not-found page, unless `ENABLE_KIT=1` is set.

```tsx
import { Button, Card, Field, Input, PageHeader, useToast } from "@/components/ui";
```

No dependencies: hand-written React and CSS. Do not write one-off buttons, dialogs, tables or colours in a feature; if something general is missing, report it.

## Rules

**Server or client.** These files have no `"use client"` and work in server components: `Icon`, `Button`, `IconButton`, `LinkButton`, `ButtonGroup`, everything in `Feedback.tsx` (Badge, Alert, Spinner, Skeleton, ProgressBar, EmptyState, ErrorState), `Layout.tsx` (Stack, Row, Grow, Grid, Divider, Card, Section, PageHeader, WidePage, Toolbar, FilterBar) and `Data.tsx` (SimpleTable, DescriptionList, KeyValue, StatCard, Timeline, Pagination, CodeBlock, Kbd, Avatar). The logic files (`keys.ts`, `nav-model.ts`, `recipients.ts`, `date-range.ts`, `text-diff.ts`, `list-logic.ts`, `place.ts`) are plain functions with no React: usable anywhere, and tested in `apps/web/test/kit-logic.test.ts`. Everything else is a client component. A server page can render any of them, but it cannot pass a **function** to a client component: `Table` (cell renderers), `DropdownMenu` (`onSelect`), `Tabs`, `Dialog` and anything with `onClick` must be used from a file that starts with `"use client"`. `Button` itself is server-safe, but an `onClick` is a function, so a clickable button always lives in a client file.

**Styling.** Tokens (colour, spacing, radius, shadow, type, z-index) are CSS variables in `app/globals.css`. Component CSS is in `components/ui/styles/*.css`, one file per group, all classes prefixed `ui-`, loaded once by `app/layout.tsx`. In a feature, lay things out with `Stack`, `Row`, `Grid` and `Card`. When you need a one-off style, use an inline `style` with tokens (`style={{ marginTop: "var(--s-3)" }}`); never hard-code a colour, or dark mode breaks. Two utility classes are fine to use directly: `ui-muted` (small grey text) and `ui-sr-only` (screen-reader-only text).

**Themes.** Each colour is written once in `app/globals.css` as `light-dark(light, dark)`; there is no second copy of the palette. Which side applies follows `color-scheme`: the system setting, unless `<html data-theme="light|dark">` is set (the toggle saves the choice in `localStorage.theme`). `data-theme` also works on any element, for a themed preview. To add a colour, add one `--name: light-dark(#light, #dark);` line to the `:root, [data-theme]` block. Check every screen in both.

**Accessibility.** Every input needs a label: wrap it in `Field`, or pass `aria-label`. `IconButton` requires `label`. Do not show information by colour alone: give a `Badge` text. Do not remove focus rings.

**Phones.** Check at 390px wide. Put long text inside `Grow` (it wraps instead of overflowing). `Row` wraps by default. Tables scroll sideways inside themselves. A button label that is wider than its container wraps inside the button. For text that only screen readers should get, use `ui-sr-only` on a `span` or `div`, never on a `table` (a table ignores the 1px size and widens the page; wrap it in a `ui-sr-only` div).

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

Add the screen to `lib/nav.ts` with one line: `{ href: "/senders", label: "Senders", group: "Mail", icon: "users" },` (see "Shell" below for groups, counters and hidden screens). A screen that needs the whole window width (a mail client) wraps its content in `<WidePage>`.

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
- See `components/rules/RuleBuilder.tsx` (with `WhenSection`, `ThenSection` and `TrustSection` beside it) for a full example: controlled fields, per-field errors from the server, and a live summary.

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
| `Button` | Any action | `variant` primary / secondary (default) / ghost / danger, `size` sm / md / lg, `icon`, `iconEnd`, `loading`, `block`, `nowrap`, `type` (default "button") |
| `IconButton` | A button with only an icon | `icon`*, `label`* (accessible name and hover title), `variant` (default ghost), `size`, `loading` |
| `LinkButton` | A link that looks like a button | `href`*, plus Button's `variant`, `size`, `icon`, `iconEnd`, `block` |
| `ButtonGroup` | Joins buttons into a segmented control | `label`. Mark the chosen button with `aria-pressed` |
| `CopyButton` | Copies text, confirms for 2 seconds | `text`*, `label` (default "Copy") |
| `SplitButton` | A main action plus an arrow that opens related actions (Send ▾ Send later) | Button's props, plus `items`* (menu items, as for `DropdownMenu`), `menuLabel`* |
| `SegmentedControl` | One choice from two to five, always visible (a view switch) | `options`* `[{ value, label, icon, disabled }]`, `value`*, `onChange(value)`*, `label`*, `size` sm / md, `block` |
| `DownloadButton` | Saves a file, from an export route or from data on the page | `filename`*, `href` (same-site path) or `content` (function returning text, Blob or bytes; may be async), `type`, `onDone(result)` |
| `ShortcutHint` | A keyboard shortcut drawn as key caps | `keys`* in useHotkeys spelling (`"mod+k"`, or several: `["j", "k"]`), children (what it does) |

```tsx
<Button variant="primary" icon="plus" onClick={add}>New rule</Button>
<IconButton icon="trash" label="Delete rule" variant="danger" onClick={remove} />
<LinkButton href="/rules" iconEnd="arrow-right">Rules</LinkButton>
<ButtonGroup label="Period"><Button aria-pressed={p === "day"} onClick={() => setP("day")}>Day</Button>…</ButtonGroup>
<CopyButton text={webhookUrl} label="Copy link" />
```

One primary button per view. `danger` is for destructive actions; pair it with `useConfirm`.

A label wider than its container wraps inside the button, so a long label never pushes a phone page sideways. Pass `nowrap` to keep one line; buttons inside a `ButtonGroup`, a `SplitButton` and a table's action cell never wrap. `SegmentedControl` is a radio group (arrow keys move and choose) for a choice; `ButtonGroup` is for actions. `ShortcutHint` shows ⌘ on a Mac and Ctrl elsewhere, and hides on touch-only devices. `downloadFile(name, content, type?)` is the function behind `DownloadButton`; both pass the name through `safeFilename`, so text from a subject line or a rule name is safe in a file name.

```tsx
<SegmentedControl label="View" value={view} onChange={setView} options={[{ value: "list", label: "List", icon: "list" }, { value: "board", label: "Board" }]} />
<SplitButton variant="primary" icon="send" menuLabel="More ways to send" onClick={send} items={[{ label: "Send later…", onSelect: schedule }]}>Send</SplitButton>
<DownloadButton filename={`rules-${day}.json`} type="application/json" content={() => JSON.stringify(rules, null, 2)}>Download rules</DownloadButton>
<DownloadButton filename="export.json" href="/api/account/export">Download everything</DownloadButton>
<ShortcutHint keys="mod+k">Jump to a screen</ShortcutHint>
```

### Forms (`Field.tsx`, `Inputs.tsx`, `TagInput.tsx`, `Compose.tsx`, `Combobox.tsx`, `Dates.tsx`, `Controls.tsx`)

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
| `RecipientInput` | Email recipients as chips | `value` + `onChange(Recipient[])` or `defaultValue`, `name`, `placeholder`, `max`. A `Recipient` is `{ email, name? }` |
| `ComposeField` | The body of an email: plain text that grows as you write, with a count | `value` + `onChange(text)` or `defaultValue`, `onSubmit(text)` (Ctrl/Cmd+Enter), `minRows` (6), `maxRows` (24), `maxLength`, `toolbar` |
| `Combobox` | A text box that suggests matching choices (a rule, a label, a contact) | `options`* `[{ value, label, hint, disabled }]`, `value` + `onChange(value, option)` or `defaultValue`, `allowCustom`, `onSearch(text)` + `loading` (server-side search), `placeholder`, `empty`, `name` |
| `MultiSelect` | Choose several from a long list, with search | `options`*, `label`*, `value` + `onChange(string[])` or `defaultValue`, `placeholder`, `max`, `name` |
| `DateRangePicker` | A period: shortcuts, or a start and an end day | `value`* `{ from, to } \| null` (days as "YYYY-MM-DD"), `onChange`*, `presets`, `min`, `max`, `maxDays`, `placeholder` (allows "no range"), `label` |
| `DateTimePicker` | One local date and time (snooze until, send later) | `value` + `onChange("YYYY-MM-DDTHH:mm" or "")` or `defaultValue`, `min`, `max`, `stepMinutes`, `name` |
| `InlineEdit` | Text that becomes a text box when pressed, for renaming in place | `value`*, `onSave(text)`* (return an error string to refuse), `label`*, `placeholder`, `maxLength`, `required` |

```tsx
<Field label="Forward to" hint="A fixed address you choose." error={error}><Input type="email" name="to" /></Field>
<Field label="Daily cap"><NumberInput name="cap" defaultValue={20} min={1} max={200} /></Field>
<Field label="From"><TagInput value={from} onChange={setFrom} validate={(v) => (v.includes("@") ? null : "Enter an address or an @domain.")} /></Field>
<SearchInput aria-label="Search senders" value={query} onChange={setQuery} />
<Switch label="Send me a daily digest" checked={on} onChange={(e) => setOn(e.target.checked)} />
<RadioGroup label="Trust" name="trust" value={trust} onChange={setTrust} options={[{ value: "suggest", label: "Suggest only" }]} />
```

`Checkbox`, `Radio`, `Switch` and `RadioGroup` carry their own label: do not wrap them in `Field`. `Switch` is for settings that apply at once; use `Checkbox` inside a form that has a Save button. `TagInput` adds what was typed on Enter, comma or when focus leaves. Every single-line control (`Input` of any type, `Select`, `NumberInput`) has the same height, so they line up side by side in a `Grid`.

**Writing an email.** Put `RecipientInput`, `ComposeField`, `Combobox`, `MultiSelect` and `DateTimePicker` inside a `Field` for their label.

```tsx
const [to, setTo] = useState<Recipient[]>([]);
<Field label="To"><RecipientInput value={to} onChange={setTo} placeholder="name@example.com" max={50} /></Field>
<Field label="Message"><ComposeField value={body} onChange={setBody} maxLength={10000} onSubmit={send} /></Field>
<Field label="Rule"><Combobox options={rules} value={ruleId} onChange={setRuleId} placeholder="Find a rule" /></Field>
<Field label="Labels"><MultiSelect label="Labels" options={labels} value={chosen} onChange={setChosen} /></Field>
<DateRangePicker value={range} onChange={setRange} placeholder="Any time" maxDays={366} />
<Field label="Snooze until"><DateTimePicker value={when} onChange={setWhen} min={toLocalDateTime(new Date())} /></Field>
<h1><InlineEdit label="Rule name" value={name} onSave={async (next) => (await rename(next)).ok ? null : "That name is taken."} /></h1>
```

- `RecipientInput`: Enter, comma, semicolon, Space or Tab adds an address. Pasting a list (commas, semicolons, new lines, `Name <address>`) adds every valid address and leaves the rest in the box with a message. Left arrow or Backspace at the start moves onto the chips; there, arrows move, Delete or Backspace removes, Enter edits. The helpers are exported: `isEmail`, `parseRecipient`, `splitRecipients`, `addRecipients`, `formatRecipient`. Validate on the server too.
- `ComposeField` is plain text only (no formatting, no HTML). With `maxLength` the counter turns red past the limit but typing is not cut off, so a paste is never lost: check the length before sending.
- `Combobox`: Down opens, arrows move, Enter picks, Escape closes and restores, clearing the text clears the choice. Use `Select` for a short fixed list. With `onSearch`, pass the server's matches back in `options` (the component then does not filter).
- `DateRangePicker` and `DateTimePicker` use the device's own date and time boxes, so they work with keyboards, screen readers and phone pickers. Days and date-times are local to the reader; turn a date-time into an instant with `new Date(value)`. Helpers: `RANGE_PRESETS`, `formatRange`, `addDays`, `toDay`, `toLocalDateTime`, `rangeProblem`.
- `InlineEdit`: Enter or leaving the box saves, Escape cancels. It takes the look of what it sits in, so put it inside the heading or cell it edits.

### Feedback (`Feedback.tsx`, `Toast.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Badge` (alias `Pill`) | Small status label | `tone` neutral / good / warn / bad / info / accent, `icon`, `dot` |
| `Alert` (alias `Notice`) | A message in the page | `tone` (default info), `title`, `actions`, children |
| `Spinner` | Activity indicator | `size` sm / md / lg, `label` (announced) |
| `Skeleton` | Placeholder while loading | `lines`, or `height` (+ `width`), or `circle` |
| `ProgressBar` | Progress of a long task or a budget | `label`*, `value`, `max` (default 100), `tone`; omit `value` for indeterminate |
| `Banner` | The state of the whole page or account (mailbox disconnected, read-only, offline) | `title`*, `tone`, `actions`, `onDismiss`, `sticky`, children |
| `EmptyState` | Nothing in a list yet | `title`*, `description`, `icon`, `action`, `compact` |
| `ErrorState` | A part of the screen failed | `title`, `message`, `action`, `compact` |
| `useToast()` | Short confirmation after an action | `toast({ title, description, tone, duration, action })`, `toast.success(title, description?)`, `toast.error(…)`, `toast.dismiss(id)` |

```tsx
<Badge tone="warn" icon="clock">Needs approval</Badge>
<Alert tone="bad" title="Could not reach the mailbox" actions={<Button size="sm">Reconnect</Button>}>The connection was refused.</Alert>
<ProgressBar label="Messages checked" value={320} max={500} />
```

Put a `Banner` first on the page, above the `PageHeader`. Banner for the whole page, `Alert` for one part of it, toast for the result of an action. The types `Tone` and `ToastTone` are exported. `ToastProvider` and `ConfirmProvider` are already mounted by the shell.

### Overlays (`Dialog.tsx`, `Confirm.tsx`, `Floating.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `Dialog` | Modal for a short task | `open`*, `onClose`*, `title`*, `description`, `footer`, `size` sm / md / lg, `dismissible` (default true) |
| `Drawer` | Side panel for details or a longer form | same as Dialog, plus `side` right (default) / left / bottom |
| `useConfirm()` | Ask before a risky action | `await confirm({ title, message, confirmLabel, cancelLabel, danger })` → boolean |
| `ConfirmDialog` | The controlled form of the same | `open`*, `onConfirm`*, `onCancel`*, `busy`, plus the options above |
| `DropdownMenu` | A button that opens a list of actions | `trigger`* (one Button/IconButton), `items`* `[{ label, icon, onSelect, href, danger, disabled, checked } \| { type: "separator" } \| { type: "label", label }]`, `placement`, `label` |
| `Popover` | A small panel anchored to a button | `trigger`*, `label`*, children or `(close) => node`, `placement` |
| `Tooltip` | A hint on hover, on focus, and on press-and-hold on touch screens | `content`*, one child element, `placement` (also "right" / "left"), `decorative` (the hint only repeats the control's own name) |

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

Dialogs and drawers trap focus, close on Escape or a press on the backdrop, lock page scroll and return focus to the opener. Focus starts on the element marked `data-autofocus`, else the first control. On phones a Dialog becomes a bottom sheet. The content is unmounted while closed, so its state resets on each open. Dialogs, drawers, menus, popovers and tooltips fade out when they close (about 140ms; at once with reduced motion). While a dialog fades out it keeps showing what it showed when open, even if the page has already cleared that state, and it no longer blocks clicks or shortcuts. To build your own overlay with the same behaviour use `usePresence(open)` from `layers.tsx`. Menus: Enter / Space / ArrowDown open; arrows, Home, End and typing a first letter move; Escape closes. The `trigger` of a menu or popover and the child of a tooltip must be a single kit button or native element (it receives `ref`, `onClick` and aria attributes). On a touch screen a tooltip shows when the control is pressed and held, and stays for a moment after the finger lifts; a plain tap only presses the control. Tooltips are still hints only: never put essential information in one.

### Layout (`Layout.tsx`, `Tabs.tsx`, `Panes.tsx`, `Controls.tsx`)

| Component | Purpose | Props that matter |
|---|---|---|
| `PageHeader` | Top of every screen (the only h1) | `title`*, `description`, `actions`, `eyebrow` |
| `Section` | A titled part of a page (h2) | `title`*, `description`, `actions`, `id` |
| `Card` | Bordered panel | `title`, `description`, `actions`, `footer`, `flush` (no body padding), `fill` (stretch to the grid row, so footers line up), `tone` warn / bad / good, `as` |
| `WidePage` | Lets one page use the full window width | children |
| `SplitPanes` | Two or three resizable panes side by side (list / reader / side panel) | `panes`* `[{ id, title, content, size, minSize, maxSize }]`, `label`*, `active` + `onActiveChange` (the pane shown on phones), `storageKey`, `height`, `stackBelow` (default 760) |
| `Stepper` | The header of a multi-step flow | `steps`* `[{ id, label, description }]`, `current`*, `label`*, `onStepClick(id)` (finished steps become buttons) |
| `Stack` | Vertical layout | `gap` 0–7 (default 4), `align`, `as` |
| `Row` | Horizontal layout that wraps | `gap` (default 2), `align` (default center), `justify` start / center / end / between, `nowrap` |
| `Grow` | Child of a Row that takes the remaining width and wraps its text | `style={{ flexBasis: 260 }}` sets when it drops to its own line |
| `Grid` | Equal columns that collapse on narrow screens | `min` (narrowest column in px, default 220), `gap` |
| `Divider` | Horizontal rule | |
| `Toolbar` | Controls above a list | children (left), `end` (right), `label` |
| `FilterBar` | Search and filters above a list | `label` |
| `SectionNav` | Links between one area's own screens, under the page header. Marks the current one by itself | `label`*, `links`* `[{ href, label, count }]` |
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

`Stack` stretches its children to full width; wrap a button in a `Row` to keep its natural width. Only the selected tab's content is mounted. Give every `Card` in a `Grid` the `fill` prop when the cards have footers: each then takes the height of its row and the footers line up.

**SplitPanes.** Give every pane but one a `size` (pixels); the one without takes the rest. Dividers drag, and move with the arrow keys when focused (Shift for bigger steps, Home and End for the limits, double-click to reset); with `storageKey` the widths are remembered in the browser. Below `stackBelow` pixels of its own width the layout shows one pane at a time with a back button to the pane before it, so set `active` when the user opens something. It needs a height: by default the window height minus room for the page header; pass `height` to change it. Use it inside `<WidePage>`.

```tsx
<WidePage>
  <PageHeader title="Inbox" />
  <SplitPanes label="Mail" storageKey="mail" active={pane} onActiveChange={setPane} panes={[
    { id: "list", title: "Messages", size: 340, minSize: 260, maxSize: 520, content: <VirtualList … onActivate={(mail) => { open(mail); setPane("reader"); }} /> },
    { id: "reader", title: "Message", content: <Reader mail={opened} /> },
    { id: "side", title: "Details", size: 280, content: <Details mail={opened} /> },
  ]} />
</WidePage>
```

### Data (`Table.tsx`, `Data.tsx`, `Charts.tsx`, `Client.tsx`, `VirtualList.tsx`, `Code.tsx`)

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
| `VirtualList` | A list of hundreds or thousands of rows that only draws what is in view | `rows`*, `rowKey(row)`*, `renderRow(row, { index, active, selected })`*, `rowHeight`* (px, the same for every row), `label`*, `height` (default "100%"), `activeIndex` + `onActiveChange`, `onActivate(row)`, `isSelected(row)`, `onToggleSelect(row)`, `onEndReached()`, `empty` |
| `CodeView` | Code or data to read and copy: a payload, an API response | `value`* (text, or any value shown as JSON), `language` json / text, `title`, `lineNumbers`, `wrap`, `maxHeight`, `actions` |
| `DiffView` | What changed between two texts | `before`*, `after`*, `mode` lines (default) / words, `beforeLabel`, `afterLabel`, `context` (unchanged lines kept around a change, default 3), `same` |
| `CodeBlock` (alias `Pre`) | Preformatted text: an email body, a log | `wrap` (default true), `actions` |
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

**VirtualList.** Every row must be exactly `rowHeight` pixels tall (clip long text with an ellipsis); that is what keeps scrolling smooth at any length. The list is one tab stop: Up/Down, Page Up/Down, Home and End move the highlight, Enter calls `onActivate`, Space calls `onToggleSelect`. Rows may contain buttons, but keep the main action on the row itself. It needs a height: either the `height` prop or a parent with one (a `SplitPanes` pane has one). For paging, load more in `onEndReached`.

```tsx
<VirtualList label="Messages" rows={mails} rowKey={(mail) => mail.id} rowHeight={56} height={480}
  onActivate={open} isSelected={(mail) => picked.has(mail.id)} onToggleSelect={toggle} onEndReached={loadMore}
  renderRow={(mail) => (<><Avatar name={mail.from} size={28} /><Grow>…</Grow></>)} />
```

**DiffView and CodeView.** `DiffView` marks changes with + and − signs and `<ins>`/`<del>`, never by colour alone. Use `mode="words"` for one sentence or a short value, the default for multi-line text; `context={0}` shows only the changed lines. The comparison functions are exported (`diffLines`, `diffWords`, `diffStats`). `CodeView` is read-only, with Copy and a wrap switch; `CodeBlock` stays the choice for an email body.

```tsx
<DiffView before={describe(current)} after={describe(suggested)} beforeLabel="Now" afterLabel="After the change" context={0} />
<CodeView title="webhook-payload.json" value={payload} lineNumbers />
```

`Table` sorts its own rows by default (numbers, dates and text; empty values last when ascending). A column without `cell` shows `row[key]` as text. Pass `sort` and `onSortChange` together when the server sorts. Charts take their colours from `--series-1` to `--series-4`; a fifth series is ignored on purpose, so group the rest into "Other". Charts have a hover tooltip, arrow-key reading and a hidden data table; pass `format` for money or percentages. `DateTime` and `RelativeTime` show UTC until the page has loaded, then switch to the reader's time zone.

### Icons (`Icon.tsx`)

`<Icon name="check" size={18} label="Done" />`. Without `label` the icon is decorative. `ICON_NAMES` lists every name and `IconName` is their type; the picture of each is on /kit. In `lib/nav.ts`, in menu items and in every kit prop named `icon`, a wrong name is a type error. `Icon` itself still accepts any string and draws a dot for an unknown one, so a name that comes from data cannot break a page. Names:

activity, alert, archive, arrow-left, arrow-right, bell, calendar, chart, check, check-circle, chevron-down, chevron-left, chevron-right, chevron-up, clock, close, copy, dot, download, edit, external, eye, filter, flask, grid, help, home, inbox, info, key, link, list, lock, mail, menu, moon, more, plus, refresh, reply, search, send, settings, shield, sort, star, sun, tag, trash, undo, upload, user, users, x-circle, zap.

### Hooks and utilities (`hooks.ts`, `cx.ts`)

| Name | Purpose |
|---|---|
| `useApi()` | `{ run(url, { method, body, refresh }), busy, error, clearError }`. See "Calling the API" |
| `apiRequest(url, { method, body })` | The same request without state or refresh |
| `useDisclosure(initial?)` | `{ open, onOpen, onClose, onToggle, setOpen }` for dialogs and drawers |
| `useHotkeys(keys, options?)` | Page shortcuts: `useHotkeys({ a: approve, r: reject, "mod+k": openSearch, "shift+d": … })`. Off while typing in a text field or while a dialog is open, unless `allowInInputs` / `allowInDialogs`; `enabled` turns it off. A focused checkbox, radio or button does not count as typing, so there is no need to blur one after a click |
| `useNavBadges()`, `useShell()` | The sidebar counters by key, and `{ badges, rail, refreshBadges }` for content placed in the shell |
| `usePresence(open)` | `{ mounted, state, opening }` for an element that should animate out before it unmounts |
| `useConfirm()`, `useToast()` | See above |
| `cx(...parts)` | Joins class names, skipping false and empty values |

### Shell (`Shell.tsx`, `Nav.tsx`, `nav-model.ts`, `theme.ts`)

`AppShell` is mounted once in `app/layout.tsx`: a sidebar on wide screens, a top bar with a slide-in menu under 900px, the theme menu, a skip link, and the toast and confirm providers. Pages render only their own content, starting with a `PageHeader`; the shell supplies the max width and padding (`<WidePage>` lifts the max width for one page). `NavList`, `NavCount`, `AccountChip`, `ThemeToggle` and `THEME_SCRIPT` are exported for the layout, the command palette and /kit, not for features.

**Navigation** comes from `lib/nav.ts`, one line per screen:

```ts
{ href: "/review", label: "Review queue", icon: "check-circle", badge: "review" },
{ href: "/senders", label: "Senders", group: "Mail", icon: "users" },
```

- `group` is one of `NAV_GROUPS` (same file), which also fixes the order of the headings. Screens without a group come first. A new heading is one more line in `NAV_GROUPS`; a misspelt group or icon is a type error.
- An item is highlighted when the path equals its `href` or is below it; when two match (`/replies` and `/replies/settings`) the longer one wins.
- `only: "dev"` hides a screen in production unless `ENABLE_KIT=1`; `only: "sandbox"` hides it unless the account is a sandbox account. This hides the link only: the page must also refuse (see `app/kit/page.tsx`, which calls `notFound()` when `devPagesEnabled()` is false, and `app/sandbox/layout.tsx`). Because pages stream, the not-found page arrives with status 200 and a `noindex` tag (Next's documented behaviour); a real 404 status needs a check in `proxy.ts`, which does not exist yet.
- Headings fold. A folded group still shows the current screen, and shows the total of the counts it hides. The folded groups and the rail choice are kept in the `ui-nav` cookie, which the layout reads, so the first paint is already right. (It is kept per browser, not per person.)
- The arrow button at the top of the sidebar switches to an icon-only rail: names become tooltips and stay available to screen readers, counts sit on the icons.
- Keyboard: Tab reaches every entry; inside the list Up/Down, Home and End move between entries and Left/Right fold and unfold a heading.

**Count badges.** `badge: "<key>"` on a nav line shows a counter from `lib/nav-badges.ts` beside the label, in the phone menu and in the command palette. To add a counter, append one line to `COUNTERS` there:

```ts
drafts: { label: "drafts to finish", tone: "info", count: sql("select count(*)::int as n from drafts where mail_account_id = $1 and sent_at is null") },
```

`label` is read aloud after the number ("3 drafts to finish"); `tone` is warn, bad or info; the query gets the account id as `$1` and returns one integer column `n`. Counters run side by side on every request and each stands alone: one that throws is logged and left out, and the page still renders. Zero shows nothing. The layout computes the counters for each page load; the shell also re-reads `/api/nav/badges` when the user moves between screens, returns to the tab, opens the command palette, and every 30 seconds, and `useApi().run` refreshes them through `router.refresh()`. To refresh at once from a component, call `useShell().refreshBadges()`.

**Slots.** `AppShell` takes two optional props, each any React node (pass a client component for anything interactive):

| Prop | Where it shows | Today |
|---|---|---|
| `accountMenu` | Bottom of the sidebar, and again at the bottom of the phone menu while it is open | The mailbox switcher (`components/accounts/AccountSwitcher.tsx`). Not passed, the shell shows `AccountChip` |
| `topbarActions` | Right side of the top bar. Phones: between the brand and the theme button. Desktop: a slim bar above the page, shown only when this is set | Not passed: no bar on desktop |

```tsx
// app/layout.tsx
<AppShell … accountMenu={<AccountSwitcher accounts={accounts} current={account.id} />} topbarActions={<ComposeButton />}>
```

- `accountMenu` is rendered twice (sidebar and phone menu), so it must not depend on being mounted once. In the rail it has about 40px of width: give text the class `ui-rail-hide` (hidden in the rail) or read `useShell().rail`. A `DropdownMenu` with `placement="top-start"` works well there.
- Keep `topbarActions` to two or three small buttons (`size="sm"`): on a phone it shares one row with the menu button and the brand.

The app sends `robots: noindex, nofollow` for every page (`metadata` in `app/layout.tsx`).
