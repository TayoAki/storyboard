"use client";

import { ApiButton } from "@/components/Buttons";

export const SeenAllButton = () => <ApiButton url="/api/team/mentions/seen" body={{}}>Mark all as read</ApiButton>;
export const RevokeInvitation = ({ id }: { id: string }) => <ApiButton url={`/api/team/invitations/${id}`} method="DELETE" variant="danger" confirm="Withdraw this invitation? Its link stops working." confirmLabel="Withdraw">Withdraw</ApiButton>;
