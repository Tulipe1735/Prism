import { McpCallback } from "../../../../components/mcp-callback.tsx";

export default async function McpCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[]; state?: string | string[] }>;
}) {
  const { code, state } = await searchParams;
  return (
    <McpCallback
      code={typeof code === "string" ? code : undefined}
      state={typeof state === "string" ? state : undefined}
    />
  );
}
