import { Suspense } from 'react';
import Directory from '@/components/directory';

export default function Home() {
  return (
    <Suspense>
      <Directory />
    </Suspense>
  );
}
