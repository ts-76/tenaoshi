import React from 'react';
import { createRoot } from 'react-dom/client';
import './card.css';

function App() {
  return <button className="card">First edit</button>;
}

createRoot(document.getElementById('root')).render(<App />);
