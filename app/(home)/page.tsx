import Link from 'next/link';
import { repoUrl } from '@/lib/shared';

const features = [
  {
    title: '手机和电脑都能用',
    body: '工作台是网页，会话保存在服务端。电脑上开始的任务，在手机上接着聊。',
  },
  {
    title: '在你自己的电脑上执行',
    body: 'Runner 主动连接服务端，在 Windows PowerShell 或 WSL bash 里执行命令与文件操作。',
  },
  {
    title: '权限由本机决定',
    body: '根目录、档位和命令沙箱都在 Runner 本地设定，服务端改不了。',
  },
  {
    title: '能力可扩展',
    body: '本地 MCP、远程 MCP、Skills、浏览器、桌面操作和 CLI-Anything。',
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight">Prism</h1>
      <p className="mt-4 max-w-2xl text-lg text-fd-muted-foreground">
        多用户网页 Agent 服务。Agent 在服务端运行，通过你在自己电脑上连接的 Runner 执行命令与文件操作。
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/docs/deploy"
          className="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground"
        >
          部署与连接
        </Link>
        <Link href="/docs" className="rounded-lg border px-4 py-2 text-sm font-medium">
          阅读文档
        </Link>
        <a href={repoUrl} className="rounded-lg border px-4 py-2 text-sm font-medium">
          GitHub
        </a>
      </div>
      <div className="mt-14 grid gap-4 sm:grid-cols-2">
        {features.map((feature) => (
          <div key={feature.title} className="rounded-xl border bg-fd-card p-5">
            <h2 className="font-semibold">{feature.title}</h2>
            <p className="mt-2 text-sm text-fd-muted-foreground">{feature.body}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
