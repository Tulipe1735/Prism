import { WebFetchArgs } from "@prism/protocol";
import { redirect } from "next/navigation";
import { Workbench } from "../../../components/workbench.tsx";

export default async function NewSessionPage({
  searchParams,
}: {
  searchParams: Promise<{ url?: string | string[] }>;
}) {
  const parsed = WebFetchArgs.safeParse({ url: (await searchParams).url });
  if (!parsed.success || !/^https?:\/\//i.test(parsed.data.url)) redirect("/");
  return <Workbench sourceUrl={parsed.data.url} />;
}
