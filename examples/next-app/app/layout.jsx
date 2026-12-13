import PreviewReady from './preview-ready';

const editing = process.env.NODE_ENV === 'development';
export default function Layout({ children }) {
  return (
    <html lang="en" data-tenaoshi-defer={editing ? '' : undefined}>
      <body>
        {children}
        {editing && <PreviewReady />}
      </body>
    </html>
  );
}
