import Link from 'next/link';
import { Logo } from '@/components/ui';
import { BarActions } from './bar-actions';

export function AppBar({ signedIn, name }: { signedIn: boolean; name: string }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white">
      <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-4">
        <Link href="/" className="rounded-lg">
          <Logo />
        </Link>
        <BarActions signedIn={signedIn} name={name} />
      </div>
    </header>
  );
}
