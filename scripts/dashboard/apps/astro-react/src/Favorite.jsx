import { useState } from 'react';
export default function Favorite() {
  const [saved, setSaved] = useState(false);
  return (
    <button id="favorite" aria-pressed={saved} onClick={() => setSaved(!saved)}>
      お気に入り
    </button>
  );
}
