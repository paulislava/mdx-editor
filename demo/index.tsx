import React from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './EditorDemo';
import './site.css';

createRoot(document.getElementById('root')).render(<App />);
