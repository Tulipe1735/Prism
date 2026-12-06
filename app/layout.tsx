import type { Metadata } from 'next';
import { Provider } from '@/components/provider';
import './global.css';

export const metadata: Metadata = {
  title: {
    template: '%s | Prism',
    default: 'Prism',
  },
  description: '多用户网页 Agent 服务：Agent 在服务端运行，经你电脑上的 Runner 执行命令与文件操作。',
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
