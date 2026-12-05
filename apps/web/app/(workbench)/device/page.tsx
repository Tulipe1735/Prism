import { DeviceApproval } from "../../../components/device-approval.tsx";

export default async function DevicePage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>;
}) {
  const { code } = await searchParams;
  return <DeviceApproval initialCode={typeof code === "string" ? code : ""} />;
}
