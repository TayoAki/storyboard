import type { CSSProperties, ElementType, HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

type Gap = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
type Align = "start" | "center" | "end" | "stretch" | "baseline";
type Justify = "start" | "center" | "end" | "between";

type FlexProps = HTMLAttributes<HTMLElement> & {
  /** Step on the spacing scale (1 = 4px, 2 = 8px, 3 = 12px, 4 = 16px, 5 = 24px, 6 = 32px, 7 = 48px). */
  gap?: Gap;
  align?: Align;
  justify?: Justify;
  /** Render as another element, for example "ul" or "form". */
  as?: ElementType;
};

function flex(base: string, { gap, align, justify, as, className, style, ...rest }: FlexProps, defaultGap: Gap) {
  const Tag = as ?? "div";
  const g = gap ?? defaultGap;
  const vars = { "--gap": g === 0 ? "0px" : `var(--s-${g})`, ...style } as CSSProperties;
  return <Tag className={cx(base, align && `ui-align-${align}`, justify && `ui-justify-${justify}`, className)} style={vars} {...rest} />;
}

/** Children stacked top to bottom with even gaps. Default gap 4 (16px). */
export function Stack(props: FlexProps) {
  return flex("ui-stack", props, 4);
}

/** Children side by side, vertically centred, wrapping when out of room. Default gap 2 (8px). */
export function Row({ nowrap, ...props }: FlexProps & { nowrap?: boolean }) {
  return flex(cx("ui-row", nowrap && "ui-row-nowrap"), props, 2);
}

/** Lets one child of a Row take the remaining width (and shrink, so long text wraps instead of overflowing). */
export function Grow({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("ui-grow", className)} {...rest} />;
}

/** Equal columns that collapse to fewer columns on narrow screens. `min` is the narrowest a column may get. */
export function Grid({ min = 220, gap = 4, className, style, ...rest }: HTMLAttributes<HTMLDivElement> & { min?: number; gap?: Gap }) {
  const vars = { "--gap": gap === 0 ? "0px" : `var(--s-${gap})`, "--min": `${min}px`, ...style } as CSSProperties;
  return <div className={cx("ui-grid", className)} style={vars} {...rest} />;
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx("ui-divider", className)} />;
}

export type CardProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  /** Heading shown in the card's header. */
  title?: ReactNode;
  description?: ReactNode;
  /** Buttons at the right of the header. */
  actions?: ReactNode;
  footer?: ReactNode;
  /** Remove the body padding, for tables and lists that run edge to edge. */
  flush?: boolean;
  /** Take the full height of the grid row and stretch the body, so the footers of cards in one row line up. Use it for cards in a Grid. */
  fill?: boolean;
  /** Tints the left edge to flag a state. */
  tone?: "warn" | "bad" | "good";
  as?: ElementType;
};

/** A bordered panel. With `title`, `actions` or `footer` it grows a header and footer; without them it is just a padded box. */
export function Card({ title, description, actions, footer, flush, fill, tone, as, className, children, ...rest }: CardProps) {
  const Tag = as ?? "div";
  return (
    <Tag className={cx("ui-card", fill && "ui-card-fill", tone && `ui-card-${tone}`, className)} {...rest}>
      {(title || actions) && (
        <div className="ui-card-head">
          <div className="ui-grow">
            {title && <h3 className="ui-card-title">{title}</h3>}
            {description && <p className="ui-muted">{description}</p>}
          </div>
          {actions && <div className="ui-row">{actions}</div>}
        </div>
      )}
      <div className={cx("ui-card-body", flush && "ui-card-flush")}>{children}</div>
      {footer && <div className="ui-card-foot">{footer}</div>}
    </Tag>
  );
}

export type SectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & { title: ReactNode; description?: ReactNode; actions?: ReactNode };

/** A titled part of a page (an h2 with optional description and actions), followed by its content. */
export function Section({ title, description, actions, className, children, ...rest }: SectionProps) {
  return (
    <section className={cx("ui-section", className)} {...rest}>
      <div className="ui-section-head">
        <div className="ui-grow">
          <h2>{title}</h2>
          {description && <p className="ui-muted">{description}</p>}
        </div>
        {actions && <div className="ui-row">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons at the right (below the title on phones). */
  actions?: ReactNode;
  /** A line above the title, for example a back link. */
  eyebrow?: ReactNode;
  className?: string;
};

/** The top of every screen: the h1, one sentence saying what the screen is for, and the main actions. */
export function PageHeader({ title, description, actions, eyebrow, className }: PageHeaderProps) {
  return (
    <header className={cx("ui-page-head", className)}>
      <div className="ui-grow">
        {eyebrow && <div className="ui-page-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="ui-muted ui-page-desc">{description}</p>}
      </div>
      {actions && <div className="ui-row">{actions}</div>}
    </header>
  );
}

/** Wrap a page's content in this to use the full width of the window instead of the usual reading width (a mail client, a wide table). */
export function WidePage({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("ui-page-wide", className)} {...rest} />;
}

/** A bar of controls above a list or table: children on the left, `end` on the right. */
export function Toolbar({ end, label, className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { end?: ReactNode; label?: string }) {
  return (
    <div className={cx("ui-toolbar", className)} role="toolbar" aria-label={label} {...rest}>
      <div className="ui-row ui-grow">{children}</div>
      {end && <div className="ui-row">{end}</div>}
    </div>
  );
}

/** A row of filters above a list: a search box, selects, a clear button. Announced as a search area. */
export function FilterBar({ label = "Filters", className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { label?: string }) {
  return (
    <div className={cx("ui-filterbar", className)} role="search" aria-label={label} {...rest}>
      {children}
    </div>
  );
}
