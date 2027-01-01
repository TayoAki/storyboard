import type { ReactNode, RefObject } from "react";
import { Button, Icon, type IconName } from "@/components/ui";
import type { CategoryHue } from "@app/core";

/** A ring with an icon in it: on top of a question, and beside each category. */
export const Ring = ({ icon, hue = "green", size = "sm" }: { icon: IconName; hue?: CategoryHue; size?: "sm" | "lg" }) => (
  <span className="ob-ring" data-hue={hue} data-size={size} aria-hidden="true"><Icon name={icon} size={size === "lg" ? 24 : 17} /></span>
);

export type Heading = RefObject<HTMLHeadingElement | null>;
type StepProps = { heading: Heading; title: string; text?: ReactNode; children?: ReactNode };

/** One thing at a time, in the middle of the window. */
export function Centred({ heading, icon, art, title, text, children, wide }: StepProps & { icon?: IconName; art?: ReactNode; wide?: boolean }) {
  return (
    <div className="ob-centred" data-wide={wide || undefined}>
      {icon && <Ring icon={icon} size="lg" />}
      {art && <div className="ob-art">{art}</div>}
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {text && <p className="ob-lead">{text}</p>}
      {children}
    </div>
  );
}

/** A question on the left, and on the right what the answer does. The picture leaves on a narrow window. */
export function Split({ heading, icon, title, text, children, side }: StepProps & { icon: IconName; side: ReactNode }) {
  return (
    <div className="ob-split">
      <div className="ob-ask">
        <div>
          <Ring icon={icon} size="lg" />
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {text && <p className="ob-lead">{text}</p>}
          {children}
        </div>
      </div>
      <div className="ob-side">{side}</div>
    </div>
  );
}

export const Continue = ({ onClick, loading, children = "Continue" }: { onClick: () => void; loading?: boolean; children?: ReactNode }) => (
  <Button variant="primary" size="lg" iconEnd="arrow-right" className="ob-go" loading={loading} onClick={onClick}>{children}</Button>
);

/** An answer that is one press: a row with an icon. */
export const Answer = ({ icon, onClick, disabled, chosen, children }: { icon: IconName; onClick: () => void; disabled?: boolean; chosen?: boolean; children: ReactNode }) => (
  <button type="button" className="ob-answer" onClick={onClick} disabled={disabled} aria-pressed={chosen}><Ring icon={icon} /><span>{children}</span></button>
);
