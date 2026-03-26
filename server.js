import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3006;
const BASE_PATH = '/quant';

// Serve static files from the 'dist' directory
// We serve them both at the root and at the subpath for maximum compatibility
app.use(BASE_PATH, express.static(path.join(__dirname, 'dist')));
app.use(express.static(path.join(__dirname, 'dist')));

// Fallback to index.html for SPA routing
app.get([BASE_PATH, `${BASE_PATH}/*`, '*'], (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Teletext Graphics System running on port ${PORT}`);
});
