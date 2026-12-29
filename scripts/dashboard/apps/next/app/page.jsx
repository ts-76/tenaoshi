'use client';

import Link from 'next/link';
import App from './App';
export default function Page() {
  return (
    <>
      <App />
      <Link href="/details">Details</Link>
    </>
  );
}
