import { ResetPasswordForm } from "../../../../components/account-forms.tsx";

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return <ResetPasswordForm token={(await params).token} />;
}
