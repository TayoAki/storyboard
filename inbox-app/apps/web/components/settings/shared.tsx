import type { ReactNode } from "react";
import { Alert } from "@/components/ui";

/** The settings as they cross from the server page to client forms (dates become strings). */
export type SettingsView = {
  displayName: string | null;
  timezone: string;
  confidenceThreshold: number;
  classifyModel: string | null;
  draftModel: string | null;
  dailyTokenBudget: number | null;
  autoMode: boolean;
  autoModeConfidence: number;
  autoModeDailyCap: number;
};

export type Limits = {
  confidenceThreshold: { min: number; max: number; default: number };
  dailyTokenBudget: { min: number; max: number };
  autoModeConfidence: { min: number; max: number; default: number };
  autoModeDailyCap: { min: number; max: number; default: number };
};

/** What the running deployment is configured with, read from its environment on the server. */
export type DeploymentView = {
  classifyModel: string;
  draftModel: string;
  confidenceThreshold: number;
  /** Host of the model gateway, for example "openrouter.ai". */
  modelGatewayHost: string;
  modelKeyConfigured: boolean;
  composioKeyConfigured: boolean;
};

/**
 * Marks a control whose value is stored but that the mail worker does not read
 * yet. Remove the note from a panel once the worker uses the value.
 */
export function NotAppliedYet({ children }: { children: ReactNode }) {
  return (
    <Alert tone="warn" title="Saved, but not applied yet">
      {children}
    </Alert>
  );
}

export const number = (value: number) => value.toLocaleString("en");
