import { useMemo, useState } from 'react';
import { scaffoldDesignSystem } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';
import { downloadArchive } from './token-export.js';

export function TokenScaffold() {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const [brand, setBrand] = useState('#365acf');
  const [name, setName] = useState('tokens.css');
  const files = useMemo(() => (open ? scaffoldDesignSystem(brand) : []), [brand, open]);
  return (
    <details
      className="token-setup token-scaffold"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t('React starter kit')}</summary>
      {open && (
        <>
          <div className="organize-actions">
            <label>
              {t('Starter color')}
              <input
                type="color"
                value={brand}
                onChange={(event) => setBrand(event.target.value)}
              />
            </label>
            <select
              aria-label={t('Starter file')}
              value={name}
              onChange={(event) => setName(event.target.value)}
            >
              {files.map((file) => (
                <option key={file.name}>{file.name}</option>
              ))}
            </select>
          </div>
          <pre style={{ maxHeight: 180, overflow: 'auto' }}>
            {files.find((file) => file.name === name)?.content}
          </pre>
          <button type="button" onClick={() => downloadArchive('design-system.zip', files)}>
            {t('Download starter ZIP')}
          </button>
        </>
      )}
    </details>
  );
}
