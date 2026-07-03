import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Minimal 1x1 translucent PNG pixel base64 to act as placeholder
const base64Png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const buffer = Buffer.from(base64Png, 'base64');

const files = [
  'apple_logo.png',
  'samsung_logo.png',
  'huawei_logo.png',
  'iphone15_1.png',
  'iphone15_2.png',
  's24_1.png',
  'mate60_1.png'
];

files.forEach(f => {
  const filePath = path.join(uploadsDir, f);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, buffer);
    console.log(`Created placeholder asset: ${f}`);
  }
});
