/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, Image as ImageIcon, Sliders, Download, ZoomIn, ZoomOut, RefreshCw, FileText } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// --- Types ---

interface Selection {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Settings {
  blackLevel: number;
  whiteLevel: number;
  gamma: number;
  numColors: number;
  paletteIndex: number;
}

// --- Constants ---

const TARGET_WIDTH = 76;
const TARGET_HEIGHT = 72;
const ASPECT_RATIO = TARGET_WIDTH / TARGET_HEIGHT;

const CLUTS: [number, number, number][][] = [
  // CLUT 0: Standard 8
  [[0, 0, 0], [255, 0, 0], [0, 255, 0], [255, 255, 0], [0, 0, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255]],
  // CLUT 1: Pastels/Lighter
  [[0, 0, 0], [255, 127, 127], [127, 255, 127], [255, 255, 127], [127, 127, 255], [255, 127, 255], [127, 255, 255], [255, 255, 255]],
  // CLUT 2: Muted/Darks
  [[0, 0, 0], [170, 0, 0], [0, 170, 0], [170, 170, 0], [0, 0, 170], [170, 0, 170], [0, 170, 170], [170, 170, 170]],
  // CLUT 3: Deep Darks
  [[0, 0, 0], [85, 0, 0], [0, 85, 0], [85, 85, 0], [0, 0, 85], [85, 0, 85], [0, 85, 85], [85, 85, 85]]
];

const PALETTE_MAP = [
  { fg: 0, bg: 0, label: "000: FG 0, BG 0" },
  { fg: 0, bg: 1, label: "001: FG 0, BG 1" },
  { fg: 0, bg: 2, label: "010: FG 0, BG 2" },
  { fg: 1, bg: 1, label: "011: FG 1, BG 1" },
  { fg: 1, bg: 2, label: "100: FG 1, BG 2" },
  { fg: 2, bg: 1, label: "101: FG 2, BG 1" },
  { fg: 2, bg: 2, label: "110: FG 2, BG 2" },
  { fg: 2, bg: 3, label: "111: FG 2, BG 3" }
];

// --- Helper Functions ---

function medianCut(pixels: Uint8ClampedArray, numColors: number): [number, number, number][] {
  const counts = new Map<string, {r:number, g:number, b:number, count:number}>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i];
    const g = pixels[i+1];
    const b = pixels[i+2];
    const key = `${r},${g},${b}`;
    const existing = counts.get(key);
    if (existing) existing.count++;
    else counts.set(key, {r, g, b, count: 1});
  }
  
  let colorList = Array.from(counts.values());
  if (colorList.length === 0) return [[0, 0, 0]];
  if (colorList.length <= numColors) return colorList.map(c => [c.r, c.g, c.b]);

  type Cluster = {
    colors: {r:number, g:number, b:number, count:number}[];
    range: number;
    totalCount: number;
  };

  function getClusterInfo(colors: {r:number, g:number, b:number, count:number}[]): Cluster {
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    let totalCount = 0;
    for (const c of colors) {
      if (c.r < minR) minR = c.r; if (c.r > maxR) maxR = c.r;
      if (c.g < minG) minG = c.g; if (c.g > maxG) maxG = c.g;
      if (c.b < minB) minB = c.b; if (c.b > maxB) maxB = c.b;
      totalCount += c.count;
    }
    const rRange = maxR - minR;
    const gRange = maxG - minG;
    const bRange = maxB - minB;
    // Use raw range for priority to avoid suppressing vibrant colors
    return { colors, range: Math.max(rRange, gRange, bRange), totalCount };
  }

  let clusters: Cluster[] = [getClusterInfo(colorList)];

  while (clusters.length < numColors) {
    clusters.sort((a, b) => b.range - a.range);
    const target = clusters[0];
    if (target.range === 0 || target.colors.length <= 1) break;

    // Find split channel
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    for (const c of target.colors) {
      if (c.r < minR) minR = c.r; if (c.r > maxR) maxR = c.r;
      if (c.g < minG) minG = c.g; if (c.g > maxG) maxG = c.g;
      if (c.b < minB) minB = c.b; if (c.b > maxB) maxB = c.b;
    }
    const rRange = maxR - minR;
    const gRange = maxG - minG;
    const bRange = maxB - minB;
    const ch = rRange >= gRange && rRange >= bRange ? 'r' : (gRange >= bRange ? 'g' : 'b');

    target.colors.sort((a, b) => a[ch] - b[ch]);
    
    // Split at median of unique colors to ensure outliers are preserved
    const mid = Math.floor(target.colors.length / 2);
    
    clusters.splice(0, 1, 
      getClusterInfo(target.colors.slice(0, mid)), 
      getClusterInfo(target.colors.slice(mid))
    );
  }

  return clusters.map(cl => {
    let r = 0, g = 0, b = 0, total = 0;
    for (const c of cl.colors) {
      r += c.r * c.count;
      g += c.g * c.count;
      b += c.b * c.count;
      total += c.count;
    }
    return [Math.round(r / total), Math.round(g / total), Math.round(b / total)];
  });
}

function findClosestColor(color: [number, number, number], palette: [number, number, number][]): [number, number, number] {
  let minDist = Infinity;
  let closest = palette[0];

  for (const p of palette) {
    const dr = color[0] - p[0];
    const dg = color[1] - p[1];
    const db = color[2] - p[2];
    const dist = dr * dr + dg * dg + db * db;
    if (dist < minDist) {
      minDist = dist;
      closest = p;
    }
  }
  return closest;
}
// --- Main Component ---

export default function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [selection, setSelection] = useState<Selection>({ x: 0, y: 0, width: 200, height: 200 / ASPECT_RATIO });
  const [cropScale, setCropScale] = useState(100); // Percentage of image size
  const [settings, setSettings] = useState<Settings>({ blackLevel: 0, whiteLevel: 255, gamma: 1.0, numColors: 8, paletteIndex: 7 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [processedImageData, setProcessedImageData] = useState<ImageData | null>(null);
  const [clut2, setClut2] = useState<number[]>([0x000, 0xf00, 0x0f0, 0xff0, 0x00f, 0xf0f, 0x0ff, 0xfff]); // Default CLUT 2
  const [clut3, setClut3] = useState<number[]>([0x333, 0xf77, 0x7f7, 0xff7, 0x77f, 0xf7f, 0x7ff, 0xddd]); // Default CLUT 3

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const resetSettings = () => {
    setSettings({ blackLevel: 0, whiteLevel: 255, gamma: 1.0, numColors: 8, paletteIndex: 7 });
  };

  const resetSelection = () => {
    if (!image) return;
    const initialWidth = Math.min(image.width, image.height * ASPECT_RATIO) * 0.8;
    const initialHeight = initialWidth / ASPECT_RATIO;
    setSelection({
      x: (image.width - initialWidth) / 2,
      y: (image.height - initialHeight) / 2,
      width: initialWidth,
      height: initialHeight,
    });
    setCropScale(80);
  };

  // Handle image upload
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          setImage(img);
          // Initial selection: center of image
          const initialWidth = Math.min(img.width, img.height * ASPECT_RATIO) * 0.8;
          const initialHeight = initialWidth / ASPECT_RATIO;
          setSelection({
            x: (img.width - initialWidth) / 2,
            y: (img.height - initialHeight) / 2,
            width: initialWidth,
            height: initialHeight,
          });
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          setImage(img);
          const initialWidth = Math.min(img.width, img.height * ASPECT_RATIO) * 0.8;
          const initialHeight = initialWidth / ASPECT_RATIO;
          setSelection({
            x: (img.width - initialWidth) / 2,
            y: (img.height - initialHeight) / 2,
            width: initialWidth,
            height: initialHeight,
          });
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  // Selection dragging logic
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!image || !sourceCanvasRef.current) return;
    const rect = sourceCanvasRef.current.getBoundingClientRect();
    const scaleX = image.width / rect.width;
    const scaleY = image.height / rect.height;
    const mouseX = (e.clientX - rect.left) * scaleX;
    const mouseY = (e.clientY - rect.top) * scaleY;

    // Check if clicking inside selection
    if (
      mouseX >= selection.x && mouseX <= selection.x + selection.width &&
      mouseY >= selection.y && mouseY <= selection.y + selection.height
    ) {
      setIsDragging(true);
      setDragStart({ x: mouseX - selection.x, y: mouseY - selection.y });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !image || !sourceCanvasRef.current) return;
    const rect = sourceCanvasRef.current.getBoundingClientRect();
    const scaleX = image.width / rect.width;
    const scaleY = image.height / rect.height;
    const mouseX = (e.clientX - rect.left) * scaleX;
    const mouseY = (e.clientY - rect.top) * scaleY;

    let newX = mouseX - dragStart.x;
    let newY = mouseY - dragStart.y;

    // Constrain to image bounds
    newX = Math.max(0, Math.min(newX, image.width - selection.width));
    newY = Math.max(0, Math.min(newY, image.height - selection.height));

    setSelection(prev => ({ ...prev, x: newX, y: newY }));
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleCropScaleChange = (newScale: number) => {
    if (!image) return;
    setCropScale(newScale);
    
    const maxPossibleWidth = Math.min(image.width, image.height * ASPECT_RATIO);
    const newWidth = (newScale / 100) * maxPossibleWidth;
    const newHeight = newWidth / ASPECT_RATIO;

    setSelection(prev => {
      // Keep center point if possible
      const centerX = prev.x + prev.width / 2;
      const centerY = prev.y + prev.height / 2;
      
      let nextX = centerX - newWidth / 2;
      let nextY = centerY - newHeight / 2;

      // Constrain
      nextX = Math.max(0, Math.min(nextX, image.width - newWidth));
      nextY = Math.max(0, Math.min(nextY, image.height - newHeight));

      return {
        x: nextX,
        y: nextY,
        width: newWidth,
        height: newHeight
      };
    });
  };

  // Resize selection (simple scale for now)
  const handleWheel = (e: React.WheelEvent) => {
    if (!image) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -2 : 2;
    const nextScale = Math.max(5, Math.min(100, cropScale + delta));
    handleCropScaleChange(nextScale);
  };

  // Image Processing
  const processImage = useCallback(() => {
    if (!image) return;

    const offscreen = document.createElement('canvas');
    offscreen.width = TARGET_WIDTH;
    offscreen.height = TARGET_HEIGHT;
    const ctx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // 1. Draw selection to small canvas
    ctx.drawImage(
      image,
      selection.x, selection.y, selection.width, selection.height,
      0, 0, TARGET_WIDTH, TARGET_HEIGHT
    );

    const imageData = ctx.getImageData(0, 0, TARGET_WIDTH, TARGET_HEIGHT);
    const data = imageData.data;

    // 2. Apply Black/White levels and Gamma
    const black = settings.blackLevel;
    const white = settings.whiteLevel;
    const gamma = settings.gamma;
    const range = white - black || 1;

    for (let i = 0; i < data.length; i += 4) {
      for (let j = 0; j < 3; j++) {
        let val = data[i + j];
        // Normalize to 0-1 based on levels
        val = (val - black) / range;
        val = Math.max(0, Math.min(1, val));
        
        // Apply Gamma
        if (gamma !== 1.0) {
          val = Math.pow(val, 1 / gamma);
        }
        
        data[i + j] = val * 255;
        // Quantize to 12-bit color (4 bits per channel)
        data[i + j] = Math.round(data[i + j] / 17) * 17;
      }
    }

    // 3. Median Cut Color Reduction
    const rawPalette = medianCut(data, settings.numColors);

    // 4. Update CLUT 2 and 3 if they are used
    const pInfo = PALETTE_MAP[settings.paletteIndex];
    
    // Convert rawPalette to 12-bit hex
    const hexPalette = rawPalette.map(c => {
      const r = Math.round(c[0] / 17);
      const g = Math.round(c[1] / 17);
      const b = Math.round(c[2] / 17);
      return (r << 8) | (g << 4) | b;
    });

    // Update clut2 and clut3 states
    // We split the raw palette into two halves for CLUT 2 and CLUT 3
    const newClut2 = hexPalette.slice(0, 8).concat(new Array(8 - Math.min(8, hexPalette.length)).fill(0x000));
    const newClut3 = hexPalette.slice(8, 16).concat(new Array(8 - Math.max(0, hexPalette.length - 8)).fill(0x000));

    // Update states if they changed (to avoid infinite loops if we add them to dependencies)
    if (JSON.stringify(newClut2) !== JSON.stringify(clut2)) setClut2(newClut2);
    if (JSON.stringify(newClut3) !== JSON.stringify(clut3)) setClut3(newClut3);

    // 5. Determine available colors based on paletteIndex
    const getClutColors = (idx: number): [number, number, number][] => {
      if (idx === 0) return CLUTS[0];
      if (idx === 1) return CLUTS[1];
      if (idx === 2) return newClut2.map(h => [((h >> 8) & 0xf) * 17, ((h >> 4) & 0xf) * 17, (h & 0xf) * 17]);
      if (idx === 3) return newClut3.map(h => [((h >> 8) & 0xf) * 17, ((h >> 4) & 0xf) * 17, (h & 0xf) * 17]);
      return CLUTS[0];
    };

    const availableColors = [...getClutColors(pInfo.fg), ...getClutColors(pInfo.bg)];

    // 6. Map median cut colors to the closest available Teletext colors
    const finalPalette = rawPalette.map(color => {
      // Ensure palette colors are also quantized to 12-bit
      const quantized: [number, number, number] = [
        Math.round(color[0] / 17) * 17,
        Math.round(color[1] / 17) * 17,
        Math.round(color[2] / 17) * 17
      ];
      return findClosestColor(quantized, availableColors);
    });

    // 7. Map pixels to the final optimized palette
    for (let i = 0; i < data.length; i += 4) {
      const closest = findClosestColor([data[i], data[i + 1], data[i + 2]], finalPalette);
      data[i] = closest[0];
      data[i + 1] = closest[1];
      data[i + 2] = closest[2];
    }

    setProcessedImageData(imageData);
  }, [image, selection, settings, clut2, clut3]);

  useEffect(() => {
    processImage();
  }, [processImage]);

  // Draw source and output
  useEffect(() => {
    if (!image || !sourceCanvasRef.current) return;
    const ctx = sourceCanvasRef.current.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, sourceCanvasRef.current.width, sourceCanvasRef.current.height);
    ctx.drawImage(image, 0, 0, sourceCanvasRef.current.width, sourceCanvasRef.current.height);

    // Draw selection overlay
    const scaleX = sourceCanvasRef.current.width / image.width;
    const scaleY = sourceCanvasRef.current.height / image.height;

    ctx.strokeStyle = '#00ff00';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      selection.x * scaleX,
      selection.y * scaleY,
      selection.width * scaleX,
      selection.height * scaleY
    );
    // Semi-transparent outside
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    // Top
    ctx.fillRect(0, 0, sourceCanvasRef.current.width, selection.y * scaleY);
    // Bottom
    ctx.fillRect(0, (selection.y + selection.height) * scaleY, sourceCanvasRef.current.width, sourceCanvasRef.current.height - (selection.y + selection.height) * scaleY);
    // Left
    ctx.fillRect(0, selection.y * scaleY, selection.x * scaleX, selection.height * scaleY);
    // Right
    ctx.fillRect((selection.x + selection.width) * scaleX, selection.y * scaleY, sourceCanvasRef.current.width - (selection.x + selection.width) * scaleX, selection.height * scaleY);

  }, [image, selection]);

  useEffect(() => {
    if (!processedImageData || !outputCanvasRef.current) return;
    const ctx = outputCanvasRef.current.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(processedImageData, 0, 0);
  }, [processedImageData]);

  const [ttiFilename, setTtiFilename] = useState('1ff');

  const getPixelStatus = (x: number, y: number, data: Uint8ClampedArray) => {
    if (x >= TARGET_WIDTH || y >= TARGET_HEIGHT) return 0;
    const idx = (y * TARGET_WIDTH + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    // Any non-black pixel is considered "on" for the sixel
    return (r > 10 || g > 10 || b > 10) ? 1 : 0;
  };

  const generatePacket28 = () => {
    const bits: number[] = new Array(13 * 18).fill(0);
    const writeBits = (val: number, width: number, startBit: number) => {
      for (let i = 0; i < width; i++) {
        bits[startBit + i] = (val >> i) & 1;
      }
    };

    // Triplet 1 (bits 0-17)
    writeBits(0, 4, 0);   // Page function
    writeBits(0, 3, 4);   // Page coding
    writeBits(0, 7, 7);   // Default G0/G2
    writeBits(0, 4, 14);  // Second G0/G2 (part 1)

    // Triplet 2 (bits 18-35)
    writeBits(0, 3, 18);  // Second G0/G2 (part 2)
    writeBits(0, 1, 21);  // Left panel
    writeBits(0, 1, 22);  // Right panel
    writeBits(0, 1, 23);  // Side panel flag
    writeBits(0, 4, 24);  // Left columns
    
    // Color data (16 colors * 12 bits = 192 bits)
    // Starts at Triplet 2, bit 11 (bit index 18 + 10 = 28)
    const allColors = [...clut2, ...clut3];
    for (let i = 0; i < 16; i++) {
      const color = allColors[i];
      // BGR order: R is bits 0-3, G is 4-7, B is 8-11
      // Input is 0xRGB
      const r = (color >> 8) & 0xf;
      const g = (color >> 4) & 0xf;
      const b = color & 0xf;
      const bgr = r | (g << 4) | (b << 8); // Wait, user said BGR order, blue nibble first?
      // "bits 11–8: Blue (B), bits 7–4: Green (G), bits 3–0: Red (R)"
      // "first extracted nibble is R"
      // So yes, R is LSB.
      writeBits(bgr, 12, 28 + i * 12);
    }

    // Triplet 13 (bits 216-233)
    // Color data ends at 28 + 192 = 220.
    // Triplet 13 starts at 12 * 18 = 216.
    // So bits 216-219 are the last 4 bits of color data.
    writeBits(0, 5, 220); // Default screen color
    writeBits(0, 5, 225); // Default row color
    writeBits(0, 1, 230); // Black background substitution
    writeBits(settings.paletteIndex, 3, 231); // CLUT Pair Select (Remap)

    // Encode to TTI
    let payload = String.fromCharCode(0x40); // Designation code 0
    for (let i = 0; i < 13; i++) {
      let t = 0;
      for (let j = 0; j < 18; j++) {
        if (bits[i * 18 + j]) t |= (1 << j);
      }
      payload += String.fromCharCode((t & 0x3f) + 0x40);
      payload += String.fromCharCode(((t >> 6) & 0x3f) + 0x40);
      payload += String.fromCharCode(((t >> 12) & 0x3f) + 0x40);
    }
    return `OL,28,${payload}\n`;
  };

  const colorDist = (r: number, g: number, b: number, paletteColor: number) => {
    const pr = ((paletteColor >> 8) & 0xf) * 17;
    const pg = ((paletteColor >> 4) & 0xf) * 17;
    const pb = (paletteColor & 0xf) * 17;
    return Math.pow(r - pr, 2) + Math.pow(g - pg, 2) + Math.pow(b - pb, 2);
  };

  const getClosestColor = (r: number, g: number, b: number, palette: number[]) => {
    let minDist = Infinity;
    let bestIdx = 0;
    palette.forEach((color, idx) => {
      const dist = colorDist(r, g, b, color);
      if (dist < minDist) {
        minDist = dist;
        bestIdx = idx;
      }
    });
    return bestIdx;
  };

  const handleTTIExport = () => {
    if (!processedImageData) return;

    let tti = `DE,Image to Teletext converter\n`;
    tti += `PN,1ff00\n`;
    tti += `SC,0000\n`;
    tti += `PS,8000\n`;
    tti += `CT,8,T\n`;
    // Note: CLUT_PAIR_SELECT is handled via Packet 28, not as a TTI header property.

    if (settings.paletteIndex !== 0) {
      tti += generatePacket28();
    }

    const data = processedImageData.data;
    const fgPalette = (settings.paletteIndex === 4 || settings.paletteIndex === 7 || settings.paletteIndex === 2 || settings.paletteIndex === 6) ? clut2 : 
                     (settings.paletteIndex === 3 || settings.paletteIndex === 5) ? [0x000, 0x700, 0x070, 0x770, 0x007, 0x707, 0x077, 0x777] :
                     [0x000, 0xf00, 0x0f0, 0xff0, 0x00f, 0xf0f, 0x0ff, 0xfff];
    
    // For simplicity, assume BG palette is same as FG unless clutPairSelect=7
    const bgPalette = (settings.paletteIndex === 7) ? clut3 : fgPalette;

    const encodeTTIChar = (c: number) => {
      if (c < 0x20) return String.fromCharCode(0x1b, c + 0x40);
      return String.fromCharCode(c);
    };

    for (let row = 0; row < 24; row++) {
      const rowChars: number[] = [];
      let currentFG = 7; // White
      let currentBG = 0; // Black

      // Initial setup
      rowChars.push(0x17); // White Graphics
      rowChars.push(0x1e); // Hold Graphics

      let col = 0;
      while (col < 38 && rowChars.length < 40) {
        // Analyze 6 pixels for the current column
        const cellPixels: number[] = [];
        let tr = 0, tg = 0, tb = 0;
        for (let dy = 0; dy < 3; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const px = col * 2 + dx;
            const py = row * 3 + dy;
            const idx = (py * TARGET_WIDTH + px) * 4;
            const r = data[idx], g = data[idx+1], b = data[idx+2];
            cellPixels.push(r, g, b);
            tr += r; tg += g; tb += b;
          }
        }
        
        const avgR = tr / 6, avgG = tg / 6, avgB = tb / 6;
        const bestSingleColor = getClosestColor(avgR, avgG, avgB, fgPalette);
        
        // Check if flat (all pixels close to one color)
        let isFlat = true;
        for (let i = 0; i < 6; i++) {
          if (colorDist(cellPixels[i*3], cellPixels[i*3+1], cellPixels[i*3+2], fgPalette[bestSingleColor]) > 1500) {
            isFlat = false;
            break;
          }
        }

        // Optimization: If flat and not current BG, change BG using New Background
        if (isFlat && bestSingleColor !== currentBG) {
          if (bestSingleColor === currentFG) {
            // Already have the right FG, just need New BG
            rowChars.push(0x1d);
            currentBG = bestSingleColor;
            col++;
            continue;
          } else if (rowChars.length < 39) {
            // Need to set FG then New BG. This takes 2 chars, so we skip 2 columns to stay aligned.
            rowChars.push(0x10 + bestSingleColor);
            rowChars.push(0x1d);
            currentBG = bestSingleColor;
            currentFG = bestSingleColor;
            col += 2;
            continue;
          }
        }

        // Find best FG for this cell given current BG
        let bestFG = currentFG;
        let minError = Infinity;
        for (let f = 0; f < 8; f++) {
          let error = 0;
          for (let i = 0; i < 6; i++) {
            const pr = cellPixels[i*3], pg = cellPixels[i*3+1], pb = cellPixels[i*3+2];
            const dFG = colorDist(pr, pg, pb, fgPalette[f]);
            const dBG = colorDist(pr, pg, pb, bgPalette[currentBG]);
            error += Math.min(dFG, dBG);
          }
          if (error < minError) {
            minError = error;
            bestFG = f;
          }
        }

        if (bestFG !== currentFG) {
          // Change FG. This takes 1 char, so we skip 1 column.
          rowChars.push(0x10 + bestFG);
          currentFG = bestFG;
          col++;
          continue;
        }

        // Draw graphic character
        let val = 0;
        for (let i = 0; i < 6; i++) {
          const pr = cellPixels[i*3], pg = cellPixels[i*3+1], pb = cellPixels[i*3+2];
          const dFG = colorDist(pr, pg, pb, fgPalette[currentFG]);
          const dBG = colorDist(pr, pg, pb, bgPalette[currentBG]);
          if (dFG < dBG) {
            val |= (1 << i);
          }
        }
        let charCode = (val & 32) ? (0x60 + (val & 31)) : (0x20 + (val & 31));
        rowChars.push(charCode);
        col++;
      }

      let rowLine = "";
      let logicalLen = 0;
      for (const c of rowChars) {
        rowLine += encodeTTIChar(c);
        logicalLen++;
      }
      while (logicalLen < 40) {
        rowLine += " ";
        logicalLen++;
      }
      tti += `OL,${row + 1},${rowLine}\n`;
    }

    const blob = new Blob([tti], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ttiFilename || '1ff'}.tti`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-black text-white font-lcars uppercase tracking-wider p-4 flex flex-col gap-4">
      {/* Top Header Row */}
      <div className="flex h-12 gap-1">
        <div className="w-40 bg-lcars-orange rounded-l-full flex items-center justify-end pr-4 text-black font-bold text-xl">
          LCARS
        </div>
        <div className="flex-1 bg-lcars-tan flex items-center pl-4 text-black font-bold text-lg">
          TELETEXT GRAPHICS SYSTEM // 76x72 OPTIMIZER
        </div>
        <div className="w-32 bg-lcars-purple rounded-r-full flex items-center justify-center text-black font-bold text-sm">
          03-2426
        </div>
      </div>

      <div className="flex flex-1 gap-4 overflow-hidden">
        {/* Left Sidebar (Elbow) */}
        <div className="w-40 flex flex-col gap-1">
          <div className="h-40 bg-lcars-orange rounded-tl-[40px] flex flex-col justify-end p-4 text-black font-bold">
            <div className="text-right text-xs">SYS_01</div>
            <div className="text-right text-xs">CROP_CTRL</div>
          </div>
          <div className="lcars-block bg-lcars-tan">INPUT</div>
          <div className="lcars-block bg-lcars-purple">FILTER</div>
          <div className="lcars-block bg-lcars-blue">QUANT</div>
          <div className="lcars-block bg-lcars-pink">OUTPUT</div>
          <div className="flex-1 bg-lcars-orange rounded-bl-[40px] flex flex-col justify-start p-4 text-black font-bold">
            <div className="text-right text-xs">STATUS</div>
            <div className="text-right text-xs">ONLINE</div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col gap-4 overflow-auto">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left Column: Source & Selection */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-2 h-8 bg-lcars-blue"></div>
                <h2 className="text-lcars-blue font-bold text-xl">SOURCE_VISUALIZATION</h2>
              </div>
              
              <div className="flex justify-center">
                <motion.div 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className={`relative bg-[#111] border-2 border-lcars-blue/30 rounded-lg overflow-hidden flex items-center justify-center w-full max-w-[456px] ${!image ? 'aspect-video' : ''}`}
                  style={image ? { aspectRatio: `${image.width}/${image.height}` } : {}}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={onDrop}
                  ref={containerRef}
                >
                  {!image ? (
                    <div className="text-center p-12 space-y-4">
                      <Upload className="w-12 h-12 text-lcars-blue mx-auto opacity-50" />
                      <p className="text-lcars-blue/60 font-bold">AWAITING_INPUT_STREAM</p>
                      <label className="inline-block bg-lcars-blue lcars-pill cursor-pointer">
                        INITIALIZE_UPLOAD
                        <input type="file" className="hidden" onChange={onFileChange} accept="image/*" />
                      </label>
                    </div>
                  ) : (
                    <canvas
                      ref={sourceCanvasRef}
                      width={image.width}
                      height={image.height}
                      className="w-full h-full object-contain cursor-move"
                      onMouseDown={handleMouseDown}
                      onMouseMove={handleMouseMove}
                      onMouseUp={handleMouseUp}
                      onMouseLeave={handleMouseUp}
                      onWheel={handleWheel}
                    />
                  )}
                </motion.div>
              </div>

              <div className="bg-black border border-lcars-purple/30 p-4 rounded-lg space-y-4">
                <div className="flex items-center gap-2">
                  <div className="w-1 h-4 bg-lcars-purple"></div>
                  <span className="text-lcars-purple text-sm font-bold">QUANT_PARAMETERS</span>
                </div>
                
                <div className="space-y-3">
                  <div className="flex justify-between text-[10px] text-lcars-tan">
                    <span>CROP_SCALE</span>
                    <span>{cropScale}%</span>
                  </div>
                  <input 
                    type="range" min="5" max="100" value={cropScale}
                    onChange={(e) => handleCropScaleChange(parseInt(e.target.value))}
                    className="w-full h-4 bg-lcars-tan/20 rounded-full appearance-none cursor-pointer accent-lcars-purple"
                  />

                  <div className="flex justify-between text-[10px] text-lcars-tan">
                    <span>NUMBER_OF_COLOURS</span>
                    <span>{settings.numColors}</span>
                  </div>
                  <input 
                    type="range" min="2" max="16" value={settings.numColors}
                    onChange={(e) => setSettings(s => ({ ...s, numColors: parseInt(e.target.value) }))}
                    className="w-full h-4 bg-lcars-tan/20 rounded-full appearance-none cursor-pointer accent-lcars-purple"
                  />
                  <div className="text-[8px] text-lcars-tan/50 mt-1">
                    COLOR_DEPTH_BITS: 12 (FIXED)
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] text-lcars-tan">CLUT_PAIR_SELECT</span>
                    <select 
                      value={settings.paletteIndex}
                      onChange={(e) => setSettings(s => ({ ...s, paletteIndex: parseInt(e.target.value) }))}
                      className="w-full bg-lcars-purple lcars-pill text-black text-[10px] focus:outline-none"
                    >
                      {PALETTE_MAP.map((p, i) => (
                        <option key={i} value={i}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Output Preview */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-2 h-8 bg-lcars-pink"></div>
                <h2 className="text-lcars-pink font-bold text-xl">TELETEXT_RECONSTRUCTION</h2>
              </div>

              <div className="bg-[#080808] border-2 border-lcars-pink/30 rounded-lg p-8 flex flex-col items-center justify-center gap-6 min-h-[500px]">
                <div className="relative shadow-[0_0_50px_rgba(204,102,153,0.2)] w-full flex justify-center">
                  <canvas
                    ref={outputCanvasRef}
                    width={TARGET_WIDTH}
                    height={TARGET_HEIGHT}
                    className="w-full max-w-[456px] aspect-[76/72] image-pixelated border border-lcars-pink/50"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  <div className="absolute inset-0 pointer-events-none opacity-5 max-w-[456px] mx-auto" 
                       style={{ backgroundImage: 'linear-gradient(to right, white 1px, transparent 1px), linear-gradient(to bottom, white 1px, transparent 1px)', backgroundSize: `${100/76}% ${100/72}%` }}>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 w-full">
                  <button 
                    onClick={resetSelection}
                    className="bg-lcars-orange lcars-pill text-xs"
                  >
                    RESET_CROP
                  </button>
                  <button 
                    onClick={resetSettings}
                    className="bg-lcars-tan lcars-pill text-xs"
                  >
                    RESET_LEVELS
                  </button>
                  <button 
                    onClick={() => {
                      if (!outputCanvasRef.current) return;
                      
                      // Create a temporary canvas for scaled output
                      const scale = 8;
                      const tempCanvas = document.createElement('canvas');
                      tempCanvas.width = TARGET_WIDTH * scale;
                      tempCanvas.height = TARGET_HEIGHT * scale;
                      const tempCtx = tempCanvas.getContext('2d');
                      
                      if (tempCtx) {
                        tempCtx.imageSmoothingEnabled = false;
                        tempCtx.drawImage(outputCanvasRef.current, 0, 0, tempCanvas.width, tempCanvas.height);
                        
                        const link = document.createElement('a');
                        link.download = `teletext-graphic-${tempCanvas.width}x${tempCanvas.height}.png`;
                        link.href = tempCanvas.toDataURL('image/png');
                        link.click();
                      }
                    }}
                    className="bg-lcars-pink lcars-pill text-xs col-span-2 mt-2 py-2"
                  >
                    DOWNLOAD_SCALED_STREAM (8X)
                  </button>
                </div>
              </div>

              <div className="bg-black border border-lcars-orange/30 p-4 rounded-lg space-y-4">
                <div className="flex items-center gap-2">
                  <div className="w-1 h-4 bg-lcars-orange"></div>
                  <span className="text-lcars-orange text-sm font-bold">LEVEL_ADJUSTMENT</span>
                </div>
                
                <div className="space-y-3">
                  <div className="flex justify-between text-[10px] text-lcars-tan">
                    <span>BLACK_LVL</span>
                    <span>{settings.blackLevel}</span>
                  </div>
                  <input 
                    type="range" min="0" max="255" value={settings.blackLevel}
                    onChange={(e) => setSettings(s => ({ ...s, blackLevel: parseInt(e.target.value) }))}
                    className="w-full h-4 bg-lcars-tan/20 rounded-full appearance-none cursor-pointer accent-lcars-orange"
                  />
                  
                  <div className="flex justify-between text-[10px] text-lcars-tan">
                    <span>WHITE_LVL</span>
                    <span>{settings.whiteLevel}</span>
                  </div>
                  <input 
                    type="range" min="0" max="255" value={settings.whiteLevel}
                    onChange={(e) => setSettings(s => ({ ...s, whiteLevel: parseInt(e.target.value) }))}
                    className="w-full h-4 bg-lcars-tan/20 rounded-full appearance-none cursor-pointer accent-lcars-orange"
                  />

                  <div className="flex justify-between text-[10px] text-lcars-tan">
                    <span>GAMMA_CORR</span>
                    <span>{settings.gamma.toFixed(2)}</span>
                  </div>
                  <input 
                    type="range" min="0.1" max="3.0" step="0.05" value={settings.gamma}
                    onChange={(e) => setSettings(s => ({ ...s, gamma: parseFloat(e.target.value) }))}
                    className="w-full h-4 bg-lcars-tan/20 rounded-full appearance-none cursor-pointer accent-lcars-orange"
                  />
                </div>
              </div>

              <div className="bg-black border border-lcars-blue/30 p-4 rounded-lg space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-1 h-4 bg-lcars-blue"></div>
                    <span className="text-lcars-blue text-xs font-bold">TELETEXT_TTI_EXPORT</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4">
                  <div className="space-y-1">
                    <span className="text-[10px] text-lcars-tan">FILENAME</span>
                    <input 
                      type="text" 
                      value={ttiFilename}
                      onChange={(e) => setTtiFilename(e.target.value.replace(/[^a-z0-9]/gi, ''))}
                      className="w-full bg-[#111] border border-lcars-blue/30 rounded px-2 py-1 text-lcars-blue text-xs focus:outline-none focus:border-lcars-blue"
                      placeholder="1ff"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] text-lcars-tan">CLUT_PREVIEW</span>
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {/* Show FG CLUT */}
                    {(PALETTE_MAP[settings.paletteIndex].fg < 2 ? CLUTS[PALETTE_MAP[settings.paletteIndex].fg] : (PALETTE_MAP[settings.paletteIndex].fg === 2 ? clut2 : clut3).map(h => [((h >> 8) & 0xf) * 17, ((h >> 4) & 0xf) * 17, (h & 0xf) * 17])).map((color, i) => (
                      <div
                        key={`fg-${i}`}
                        className="aspect-square border border-white/10"
                        style={{ backgroundColor: `rgb(${color[0]}, ${color[1]}, ${color[2]})` }}
                        title={`FG ${i}: ${color.join(',')}`}
                      />
                    ))}
                    {/* Show BG CLUT */}
                    {(PALETTE_MAP[settings.paletteIndex].bg < 2 ? CLUTS[PALETTE_MAP[settings.paletteIndex].bg] : (PALETTE_MAP[settings.paletteIndex].bg === 2 ? clut2 : clut3).map(h => [((h >> 8) & 0xf) * 17, ((h >> 4) & 0xf) * 17, (h & 0xf) * 17])).map((color, i) => (
                      <div
                        key={`bg-${i}`}
                        className="aspect-square border border-white/10"
                        style={{ backgroundColor: `rgb(${color[0]}, ${color[1]}, ${color[2]})` }}
                        title={`BG ${i}: ${color.join(',')}`}
                      />
                    ))}
                  </div>
                </div>

                <button 
                  onClick={handleTTIExport}
                  className="w-full bg-lcars-blue lcars-pill text-xs py-2 flex items-center justify-center gap-2 hover:bg-lcars-blue/80 transition-colors"
                >
                  <FileText className="w-3 h-3" />
                  BEAM_DOWN_TTI_FILE
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .image-pixelated {
          image-rendering: pixelated;
          image-rendering: crisp-edges;
          -ms-interpolation-mode: nearest-neighbor;
        }
        input[type='range']::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 20px;
          height: 20px;
          background: #fff;
          border-radius: 4px;
          cursor: pointer;
        }
      `}</style>
    </div>
  );
}
