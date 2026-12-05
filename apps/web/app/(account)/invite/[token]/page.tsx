import { AcceptInviteForm } from "../../../../components/account-forms.tsx";

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return <AcceptInviteForm token={(await params).token} />;
}
