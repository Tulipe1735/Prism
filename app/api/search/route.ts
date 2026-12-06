import { source } from '@/lib/source';
import { createFromSource } from 'fumadocs-core/search/server';

export const revalidate = false;

// The default multilingual tokenizer handles Chinese.
export const { staticGET: GET } = createFromSource(source);
