import type { ReactNode } from 'react';

import { Mast, Page, TopBar } from '@/components/Page';
import { Text, type ArtName } from '@/components/ui';

/** A signing-in page: an illustrated title on cream, and the form on a rounded sheet under it. */
export function AuthPage({
  title,
  art,
  note,
  onBack,
  children,
}: {
  title: string;
  art: ArtName;
  note: string;
  onBack?: () => void;
  children: ReactNode;
}) {
  return (
    <Page panel top={<TopBar label="Supermom" onBack={onBack} />} header={<Mast tone="cream" eyebrow="Your account" title={title} art={art} />}>
      <Text color="muted">{note}</Text>
      {children}
    </Page>
  );
}
