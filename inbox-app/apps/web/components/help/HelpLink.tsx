import { Icon } from "@/components/ui";

/**
 * The small "Help" link on an app screen. Put it in the page header:
 *   <PageHeader title="Rules" actions={<><HelpLink article="create-a-rule" />…</>} />
 * A full page load, because the help centre has its own frame. `article` is a
 * slug from content/help; test/site-public.test.ts fails for one that does not exist.
 */
export function HelpLink({ article }: { article: string }) {
  return (
    <a href={`/help/${article}`} className="ui-btn ui-btn-ghost">
      <Icon name="help" size={16} />
      Help
    </a>
  );
}
