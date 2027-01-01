import { revokeCompanyInvitation } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCommand } from "@/lib/company";

/** Withdraw an invitation: its link stops working. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; invitationId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { invitationId } = await params;
  return companyCommand(request, params, z.unknown(), "Try again.", ({ db, by }) => revokeCompanyInvitation(db, { ...by, id: invitationId }));
}
