import * as xlsx from 'xlsx';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const appleData = [
  {
    Name: 'iPhone 15',
    Code: 'AP-IP15',
    Price: 799,
    Category: 'Smartphones',
    Description: 'The latest standard iPhone model with Dynamic Island and a 48MP main camera.',
    Specifications: 'Processor: A16 Bionic, RAM: 6GB, Storage: 128GB, Screen: 6.1 inches',
    ImageURLs: '/uploads/iphone15_1.png, /uploads/iphone15_2.png'
  },
  {
    Name: 'iPad Air M1',
    Code: 'AP-IPADA',
    Price: 599,
    Category: 'Tablets',
    Description: 'Thin and light iPad featuring the powerful Apple M1 chip.',
    Specifications: 'Processor: M1, RAM: 8GB, Storage: 64GB, Screen: 10.9 inches',
    ImageURLs: '/uploads/iphone15_2.png'
  }
];

const samsungData = [
  {
    Name: 'Galaxy Tab S9 FE',
    Code: 'SS-GTS9F',
    Price: 449,
    Category: 'Tablets',
    Description: 'Dynamic high refresh rate screen tablet with S-Pen inside the box.',
    Specifications: 'Processor: Exynos 1380, RAM: 6GB, Storage: 128GB, Screen: 10.9 inches',
    ImageURLs: '/uploads/s24_1.png'
  },
  {
    Name: 'Galaxy Buds 2 Pro',
    Code: 'SS-GB2P',
    Price: 229,
    Category: 'Accessories',
    Description: 'Premium wireless earbuds with active noise cancellation and 24-bit Hi-Fi sound.',
    Specifications: 'Battery Life: 5 Hours (ANC On), Noise Cancelling: Intelligent ANC, Water Resistant: IPX7',
    ImageURLs: '/uploads/s24_1.png'
  }
];

const wb = xlsx.utils.book_new();

const wsApple = xlsx.utils.json_to_sheet(appleData);
xlsx.utils.book_append_sheet(wb, wsApple, 'Apple');

const wsSamsung = xlsx.utils.json_to_sheet(samsungData);
xlsx.utils.book_append_sheet(wb, wsSamsung, 'Samsung');

const outputPath = path.join(__dirname, '..', 'products_template.xlsx');
xlsx.writeFile(wb, outputPath);
console.log('Created Excel template file at: ' + outputPath);
