'use client';
import { useEffect, useId, useState } from 'react';

function useDarkMode(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function Mermaid({ chart }: { chart: string }) {
  const id = `mermaid-${useId().replace(/[^\w-]/g, '')}`;
  const dark = useDarkMode();
  const [svg, setSvg] = useState('');

  useEffect(() => {
    let cancelled = false;
    void import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        fontFamily: 'inherit',
        theme: dark ? 'dark' : 'default',
      });
      const result = await mermaid.render(`${id}-${dark ? 'd' : 'l'}`, chart);
      if (!cancelled) setSvg(result.svg);
    });
    return () => {
      cancelled = true;
    };
  }, [chart, dark, id]);

  return (
    <div
      className="my-6 flex justify-center overflow-x-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
