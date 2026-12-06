'use client';
import SearchDialog from '@/components/search';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { type ReactNode } from 'react';

const translations: Record<string, string> = {
  'Back to Home(404 not found page)': '回到首页',
  'Close Search(search dialog)(aria-label)': '关闭搜索',
  'Close Sidebar(aria-label)': '关闭侧栏',
  'Close Sidebar(sidebar)(aria-label)': '关闭侧栏',
  'Collapse Sidebar(sidebar)(aria-label)': '收起侧栏',
  'Copied Anchor Link(heading anchor)(aria-label)': '已复制链接',
  'Copied Text(code block)(aria-label)': '已复制',
  'Copy Anchor Link(heading anchor)(aria-label)': '复制链接',
  'Copy Text(code block)(aria-label)': '复制',
  'Dark(theme switcher)(aria-label)': '深色',
  'Edit on GitHub(edit page)': '在 GitHub 上编辑此页',
  'Hide Sidebar(sidebar)': '隐藏侧栏',
  'Light(theme switcher)(aria-label)': '浅色',
  'Next Page(pagination)': '下一页',
  'No Headings(table of contents)': '没有小节',
  'No results found(search dialog)': '没有找到结果',
  'On this page(table of contents)': '本页内容',
  'Open Search(search trigger)(aria-label)': '打开搜索',
  'Open Sidebar(aria-label)': '打开侧栏',
  'Open Sidebar(sidebar)(aria-label)': '打开侧栏',
  'Page Not Found(404 not found page)': '页面不存在',
  'Previous Page(pagination)': '上一页',
  'Search failed(search dialog)': '搜索失败',
  'Search(search dialog)': '搜索文档',
  'Search(search trigger)': '搜索',
  'Show Sidebar(sidebar)': '显示侧栏',
  'Skip to Content(skip link)': '跳到正文',
  'System(theme switcher)(aria-label)': '跟随系统',
  'Table of Contents(inline table of contents)': '目录',
  'The page you are looking for might have been removed, had its name changed, or is temporarily unavailable.(404 not found page)':
    '你要找的页面可能已被删除、改名，或暂时不可用。',
  'Theme(site menu)': '主题',
  'Toggle Menu(home layout header)(aria-label)': '切换菜单',
};

export function Provider({ children }: { children: ReactNode }) {
  return (
    <RootProvider search={{ SearchDialog }} i18n={{ locale: 'zh-CN', translations }}>
      {children}
    </RootProvider>
  );
}
