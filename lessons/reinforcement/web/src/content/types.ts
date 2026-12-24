import React from 'react';

export type PartId = 'foundations' | 'classical' | 'deep' | 'llm';

export interface ChapterMeta {
  id: string;
  number: string;
  part: PartId;
  partTitle: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  readTime: string;
  tags: string[];
  pythonFile: string;
  render: (onQuizComplete: () => void) => React.ReactNode;
}
