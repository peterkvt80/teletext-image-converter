# Teletext Graphics System

A specialized tool for converting images into Teletext Level 2.5 graphics. This application allows users to upload images, crop them to the correct aspect ratio, and export them as `.tti` files compatible with Teletext editors and broadcast systems.

## Features

- **Image to Teletext Conversion**: Converts standard images into Teletext sixel graphics.
- **Automatic Palette Optimization**: Uses median cut quantization to automatically optimize CLUT 2 and CLUT 3 palettes.
- **LCARS Styled Interface**: A futuristic, Star Trek-inspired user interface.
- **TTI Export**: Generates `.tti` files with Packet 28 support for custom color remapping.
- **Real-time Preview**: See exactly how your image will look on a Teletext screen.

## Installation

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or higher recommended)
- [npm](https://www.npmjs.com/)
- [pm2](https://pm2.keymetrics.io/) (for production process management)

### Setup

1. Clone the repository or extract the package.
2. Install dependencies:
   ```bash
   npm install
   ```

## Development

To run the application in development mode with Hot Module Replacement (HMR):

```bash
npm run dev
```

The application will be available at `http://localhost:3000`.

## Production Deployment

To deploy the application on a Node server using `pm2` on port `3006` behind a proxy at `https://www.xenoxxx.com/quant/`:

### 1. Build the Application

The application is configured with a base path of `/quant/` in `vite.config.ts`. This ensures that all assets are loaded from the correct subpath.

Generate the optimized production build:

```bash
npm run build
```

This will create a `dist` directory containing the static assets.

### 2. Create a Production Server

Create a file named `server.js` in the root directory:

```javascript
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
```

### 3. Start with PM2

Run the following command to start the server with `pm2`:

```bash
pm2 start npm --name "teletext-graphics" -- start --env PORT=3006
```

Alternatively, you can start the script directly:

```bash
pm2 start server.js --name "teletext-graphics" --env PORT=3006
```

### Running with No Console Output

If you wish to suppress all console output and logs when running with `pm2`, you can redirect the output to `/dev/null`:

```bash
pm2 start server.js --name "teletext-graphics" --output /dev/null --error /dev/null --env PORT=3006
```

For a standard Node process (without PM2), you can use:

```bash
node server.js > /dev/null 2>&1 &
```

To ensure the process starts automatically on system reboot:

```bash
pm2 save
pm2 startup
```

## Usage

1. **Upload**: Drag and drop an image or use the upload button.
2. **Crop**: Adjust the selection box to the desired area.
3. **Settings**: Fine-tune levels, gamma, and color depth.
4. **Palette**: Select a CLUT pair. The system will automatically optimize custom colors.
5. **Export**: Click **BEAM_DOWN_TTI_FILE** to download the Teletext file.

## License

MIT
