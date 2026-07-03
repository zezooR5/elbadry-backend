import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import xlsx from 'xlsx';
import AdmZip from 'adm-zip';
import { v2 as cloudinary } from 'cloudinary';
import { onRequest } from 'firebase-functions/v2/https';
import { initDb, getDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 5000;

// Enable CORS and JSON body parser
app.use(cors());
app.use(express.json());

// Setup uploads folder
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

// Configure Cloudinary (automatically reads process.env.CLOUDINARY_URL)
cloudinary.config();

// Unified helper to save file buffers locally or to Cloudinary
async function saveFileBuffer(buffer, originalName) {
  if (!buffer) return '';
  if (process.env.CLOUDINARY_URL) {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { folder: 'elbadry_catalog' },
        (error, result) => {
          if (error) {
            console.error('Cloudinary upload error:', error);
            reject(error);
          } else {
            resolve(result.secure_url);
          }
        }
      );
      uploadStream.end(buffer);
    });
  } else {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const fileName = uniqueSuffix + path.extname(originalName);
    const filePath = path.join(uploadsDir, fileName);
    fs.writeFileSync(filePath, buffer);
    return `/uploads/${fileName}`;
  }
}

// Multer setup using memory storage for cloud compatibility
const storage = multer.memoryStorage();
const upload = multer({ storage });

// Helper: Response wrapper
const success = (res, data, message = 'Success') => res.json({ success: true, data, message });
const error = (res, message = 'Error', status = 500) => res.status(status).json({ success: false, message });

// -------------------------------------------------------------
// Client API Routes
// -------------------------------------------------------------

// 1. Get current version
app.get('/api/version', async (req, res) => {
  try {
    const db = await getDb();
    const row = await db.get('SELECT version_number FROM system_version ORDER BY id DESC LIMIT 1');
    return success(res, { version: row ? row.version_number : 1 });
  } catch (err) {
    return error(res, err.message);
  }
});

// 2. Get all brands
app.get('/api/brands', async (req, res) => {
  try {
    const db = await getDb();
    const brands = await db.all('SELECT * FROM brands ORDER BY name ASC');
    return success(res, brands);
  } catch (err) {
    return error(res, err.message);
  }
});

// 3. Get all products (with optional filtering and search)
app.get('/api/products', async (req, res) => {
  try {
    const { brand_id, category, page = 1, limit = 50 } = req.query;
    const db = await getDb();
    
    let query = `
      SELECT p.*, b.name as brand_name, 
             (SELECT image_url FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) as primary_image
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE 1=1
    `;
    const params = [];
    
    if (brand_id) {
      query += ' AND p.brand_id = ?';
      params.push(brand_id);
    }
    
    if (category) {
      query += ' AND p.category = ?';
      params.push(category);
    }
    
    // Pagination
    const offset = (page - 1) * limit;
    query += ' ORDER BY p.name ASC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));
    
    const products = await db.all(query, params);
    
    // Parse specifications JSON
    const parsedProducts = products.map(p => ({
      ...p,
      specifications: p.specifications ? JSON.parse(p.specifications) : {}
    }));
    
    return success(res, parsedProducts);
  } catch (err) {
    return error(res, err.message);
  }
});

// 4. Get product detail (with multiple images)
app.get('/api/products/:id', async (req, res) => {
  try {
    const db = await getDb();
    const product = await db.get(`
      SELECT p.*, b.name as brand_name 
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE p.id = ?
    `, [req.params.id]);
    
    if (!product) return error(res, 'Product not found', 404);
    
    const images = await db.all('SELECT image_url, is_primary FROM product_images WHERE product_id = ?', [product.id]);
    
    product.specifications = product.specifications ? JSON.parse(product.specifications) : {};
    product.images = images;
    
    return success(res, product);
  } catch (err) {
    return error(res, err.message);
  }
});

// 5. Search products (by code, name, category, or brand name)
app.get('/api/search', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) return success(res, []);
    
    const db = await getDb();
    const searchVal = `%${q}%`;
    
    const products = await db.all(`
      SELECT p.*, b.name as brand_name,
             (SELECT image_url FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) as primary_image
      FROM products p
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE p.name LIKE ? OR p.code LIKE ? OR p.category LIKE ? OR b.name LIKE ?
      ORDER BY p.name ASC
    `, [searchVal, searchVal, searchVal, searchVal]);
    
    const parsedProducts = products.map(p => ({
      ...p,
      specifications: p.specifications ? JSON.parse(p.specifications) : {}
    }));
    
    return success(res, parsedProducts);
  } catch (err) {
    return error(res, err.message);
  }
});

// 6. Sync endpoint (full database dump for version alignment)
app.get('/api/sync', async (req, res) => {
  try {
    const { client_version = 0 } = req.query;
    const db = await getDb();
    
    const versionRow = await db.get('SELECT version_number FROM system_version ORDER BY id DESC LIMIT 1');
    const currentVersion = versionRow ? versionRow.version_number : 1;
    
    // Always returns a clean snapshot of all brands, products, and images
    const brands = await db.all('SELECT * FROM brands');
    const products = await db.all('SELECT * FROM products');
    const images = await db.all('SELECT * FROM product_images');
    
    const parsedProducts = products.map(p => ({
      ...p,
      specifications: p.specifications ? JSON.parse(p.specifications) : {}
    }));

    return success(res, {
      server_version: currentVersion,
      needs_update: parseInt(client_version) < currentVersion,
      brands,
      products: parsedProducts,
      images
    });
  } catch (err) {
    return error(res, err.message);
  }
});

// -------------------------------------------------------------
// Admin Management API Routes
// -------------------------------------------------------------

// Admin: Add Brand
app.post('/api/admin/brands', upload.single('logo'), async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return error(res, 'Brand name is required', 400);
    
    const logoUrl = req.file ? await saveFileBuffer(req.file.buffer, req.file.originalname) : '';
    const db = await getDb();
    
    const result = await db.run('INSERT INTO brands (name, logo) VALUES (?, ?)', [name, logoUrl]);
    return success(res, { id: result.lastID, name, logo: logoUrl });
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Update Brand
app.put('/api/admin/brands/:id', upload.single('logo'), async (req, res) => {
  try {
    const { name } = req.body;
    const db = await getDb();
    
    let query = 'UPDATE brands SET name = ?';
    const params = [name];
    
    if (req.file) {
      query += ', logo = ?';
      const logoUrl = await saveFileBuffer(req.file.buffer, req.file.originalname);
      params.push(logoUrl);
    }
    
    query += ' WHERE id = ?';
    params.push(req.params.id);
    
    await db.run(query, params);
    const updatedBrand = await db.get('SELECT * FROM brands WHERE id = ?', [req.params.id]);
    return success(res, updatedBrand);
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Delete Brand
app.delete('/api/admin/brands/:id', async (req, res) => {
  try {
    const db = await getDb();
    await db.run('DELETE FROM brands WHERE id = ?', [req.params.id]);
    return success(res, null, 'Brand deleted successfully');
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Add Product
app.post('/api/admin/products', upload.array('images', 10), async (req, res) => {
  try {
    const { brand_id, name, code, price, description, category, specifications } = req.body;
    if (!brand_id || !name || !code || !price) {
      return error(res, 'Missing required fields (brand_id, name, code, price)', 400);
    }
    
    const db = await getDb();
    const result = await db.run(
      `INSERT INTO products (brand_id, name, code, price, description, category, specifications)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [brand_id, name, code, price, description, category, specifications || '{}']
    );
    const productId = result.lastID;
    
    // Save images
    if (req.files && req.files.length > 0) {
      for (let i = 0; i < req.files.length; i++) {
        const imageUrl = await saveFileBuffer(req.files[i].buffer, req.files[i].originalname);
        await db.run(
          'INSERT INTO product_images (product_id, image_url, is_primary) VALUES (?, ?, ?)',
          [productId, imageUrl, i === 0 ? 1 : 0]
        );
      }
    }
    
    return success(res, { id: productId, name, code });
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Update Product
app.put('/api/admin/products/:id', upload.array('images', 10), async (req, res) => {
  try {
    const { brand_id, name, code, price, description, category, specifications } = req.body;
    const db = await getDb();
    
    await db.run(
      `UPDATE products 
       SET brand_id = ?, name = ?, code = ?, price = ?, description = ?, category = ?, specifications = ?
       WHERE id = ?`,
      [brand_id, name, code, price, description, category, specifications || '{}', req.params.id]
    );
    
    // If new images uploaded, clear previous and add new ones (or append)
    if (req.files && req.files.length > 0) {
      await db.run('DELETE FROM product_images WHERE product_id = ?', [req.params.id]);
      for (let i = 0; i < req.files.length; i++) {
        const imageUrl = await saveFileBuffer(req.files[i].buffer, req.files[i].originalname);
        await db.run(
          'INSERT INTO product_images (product_id, image_url, is_primary) VALUES (?, ?, ?)',
          [req.params.id, imageUrl, i === 0 ? 1 : 0]
        );
      }
    }
    
    return success(res, null, 'Product updated successfully');
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Delete Product
app.delete('/api/admin/products/:id', async (req, res) => {
  try {
    const db = await getDb();
    await db.run('DELETE FROM products WHERE id = ?', [req.params.id]);
    return success(res, null, 'Product deleted successfully');
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Increment Version (Publish Update)
app.post('/api/admin/publish-update', async (req, res) => {
  try {
    const db = await getDb();
    const row = await db.get('SELECT version_number FROM system_version ORDER BY id DESC LIMIT 1');
    const currentVersion = row ? row.version_number : 1;
    const newVersion = currentVersion + 1;
    
    await db.run('INSERT INTO system_version (version_number) VALUES (?)', [newVersion]);
    return success(res, { version: newVersion }, 'Version bumped successfully. Mobile clients will be prompted to update.');
  } catch (err) {
    return error(res, err.message);
  }
});

// Admin: Import Excel file
app.post('/api/admin/import-excel', upload.single('excel'), async (req, res) => {
  try {
    if (!req.file) return error(res, 'No Excel file uploaded', 400);
    
    const db = await getDb();
    
    // Extract sheet drawings mapping helper by reading XML anchors
    const getSheetRowImages = (sheetIdx) => {
      const rowToMediaEntry = {};
      try {
        const zip = new AdmZip(req.file.buffer);
        
        // Helper to perform case-insensitive and slash-insensitive zip entry lookup
        const getEntryNormalized = (targetPath) => {
          const norm = targetPath.toLowerCase().replace(/\\/g, '/');
          return zip.getEntries().find(e => e.entryName.toLowerCase().replace(/\\/g, '/') === norm);
        };

        // 1. Get drawing path from sheet rels (e.g. xl/worksheets/_rels/sheet1.xml.rels)
        const sheetRelsEntry = getEntryNormalized(`xl/worksheets/_rels/sheet${sheetIdx}.xml.rels`);
        let drawingPath = `xl/drawings/drawing${sheetIdx}.xml`;
        if (sheetRelsEntry) {
          const relsXml = sheetRelsEntry.getData().toString('utf8');
          const drawingMatch = relsXml.match(/Type="[^"]*drawing"[^>]*Target="([^"]+)"/);
          if (drawingMatch) {
            drawingPath = drawingMatch[1].replace('../', 'xl/');
          }
        }
        
        // 2. Read drawing anchors (matching row indices and relationship IDs)
        const drawingEntry = getEntryNormalized(drawingPath);
        if (drawingEntry) {
          const drawingXml = drawingEntry.getData().toString('utf8');
          // Split at `<xdr:twoCellAnchor` or `<xdr:oneCellAnchor` to ignore attributes
          const anchors = drawingXml.split(/<xdr:(?:twoCellAnchor|oneCellAnchor)/i);
          const rIdToRow = {};
          for (const anchor of anchors) {
            const rowMatch = anchor.match(/<xdr:row>(\d+)<\/xdr:row>/);
            const rIdMatch = anchor.match(/r:embed="([^"]+)"/) || anchor.match(/r:embed='([^']+)'/);
            if (rowMatch && rIdMatch) {
              const rowNum = parseInt(rowMatch[1], 10);
              rIdToRow[rIdMatch[1]] = rowNum;
            }
          }
          
          // 3. Read drawing rels to map rId to media path (e.g. xl/drawings/_rels/drawing1.xml.rels)
          const drawingRelsPath = drawingPath.replace('xl/drawings/', 'xl/drawings/_rels/') + '.rels';
          const drawingRelsEntry = getEntryNormalized(drawingRelsPath);
          if (drawingRelsEntry) {
            const drawingRelsXml = drawingRelsEntry.getData().toString('utf8');
            const relsMatches = drawingRelsXml.matchAll(/Id=["']([^"']+)["'][^>]*Target=["']([^"']+)["']/gi);
            const rIdToTarget = {};
            for (const match of relsMatches) {
              rIdToTarget[match[1]] = match[2].replace('../media/', 'xl/media/');
            }
            
            // 4. Map row numbers to actual media zip entries
            for (const rId in rIdToRow) {
              const target = rIdToTarget[rId];
              if (target) {
                const mediaEntry = getEntryNormalized(target);
                if (mediaEntry) {
                  rowToMediaEntry[rIdToRow[rId]] = mediaEntry;
                }
              }
            }
          }
        }
      } catch (err) {
        console.error(`Error mapping images for sheet index ${sheetIdx}:`, err);
      }
      return rowToMediaEntry;
    };

    const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
    
    let brandsCreated = 0;
    let productsCreatedOrUpdated = 0;

    let sheetIdx = 1;
    // Process each Sheet. Sheet Name = Brand Name
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      
      const rangeRef = sheet['!ref'];
      if (!rangeRef) {
        sheetIdx++;
        continue;
      }
      
      const range = xlsx.utils.decode_range(rangeRef);
      
      // Get the image mapping for this sheet index!
      const rowImages = getSheetRowImages(sheetIdx);

      // Clean up brand name (e.g. "Voltme Price List" -> "Voltme")
      let brandNameClean = sheetName.trim();
      brandNameClean = brandNameClean.replace(/\b(price\s*list|catalog|list|official|products)\b/gi, '').trim();
      if (!brandNameClean) brandNameClean = sheetName.trim();

      // Find the header row and map indices
      let headerRowIndex = -1;
      let colIndices = {
        code: -1,
        name: -1,
        price: -1,
        category: -1,
        description: -1,
        specifications: -1,
        imageUrls: -1
      };

      const codePatterns = ['code', 'sku', 'item number', 'itemno', 'barcode', 'الرمز', 'كود'];
      const namePatterns = ['product name', 'item name', 'name', 'الاسم'];
      const pricePatterns = ['price', 'retail', 'rrp', 'egp', 'السعر', 'سعر'];
      const categoryPatterns = ['category', 'type', 'القسم', 'التصنيف'];
      const descPatterns = ['description', 'details', 'notes', 'الوصف', 'ملاحظات', 'ملاحظة'];
      const notesPatterns = ['notes', 'note', 'ملاحظات', 'ملاحظة'];

      // Find header row by scanning absolute cell coordinates
      for (let r = range.s.r; r <= range.e.r; r++) {
        const rowValues = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          const cellAddr = xlsx.utils.encode_cell({ c, r });
          const cell = sheet[cellAddr];
          rowValues.push(cell && cell.v !== undefined ? String(cell.v).trim() : '');
        }

        // Find if this row has a Code/Item Number column header
        const codeIdx = rowValues.findIndex(val => 
          val && codePatterns.some(p => val.toLowerCase().includes(p))
        );
        
        if (codeIdx !== -1) {
          headerRowIndex = r;
          colIndices.code = codeIdx;
          colIndices.name = rowValues.findIndex(val => val && namePatterns.some(p => val.toLowerCase().includes(p)));
          colIndices.price = rowValues.findIndex(val => val && pricePatterns.some(p => val.toLowerCase().includes(p)));
          colIndices.category = rowValues.findIndex(val => val && categoryPatterns.some(p => val.toLowerCase().includes(p)));
          colIndices.description = rowValues.findIndex(val => val && descPatterns.some(p => val.toLowerCase().includes(p)));
          colIndices.specifications = rowValues.findIndex(val => val && ['specifications', 'specs', 'المواصفات', 'المواصفة'].some(p => String(val).toLowerCase().includes(p)));
          colIndices.imageUrls = rowValues.findIndex(val => val && ['imageurl', 'image url', 'images', 'image', 'الصور', 'الصورة'].some(p => String(val).toLowerCase().includes(p)));
          break;
        }
      }

      if (headerRowIndex === -1) {
        sheetIdx++;
        continue;
      }

      // Get or create brand
      let brand = await db.get('SELECT id FROM brands WHERE name = ?', [brandNameClean]);
      let brandId;
      if (!brand) {
        const logoUrl = `/uploads/${brandNameClean.toLowerCase()}_logo_placeholder.png`;
        const bResult = await db.run('INSERT INTO brands (name, logo) VALUES (?, ?)', [brandNameClean, logoUrl]);
        brandId = bResult.lastID;
        brandsCreated++;
      } else {
        brandId = brand.id;
      }

      // Process product data rows after the header row (using absolute row indices)
      for (let r = headerRowIndex + 1; r <= range.e.r; r++) {
        // Read values from absolute cell coordinates
        const getVal = (colIdx) => {
          if (colIdx === -1) return null;
          const cellAddr = xlsx.utils.encode_cell({ c: colIdx, r });
          const cell = sheet[cellAddr];
          return cell && cell.v !== undefined ? cell.v : null;
        };

        const codeVal = getVal(colIndices.code);
        if (codeVal === undefined || codeVal === null || String(codeVal).trim() === '') continue;

        let nameVal = getVal(colIndices.name);
        let descVal = getVal(colIndices.description);

        // Fallback: If no direct "Name" column found, but "Description" exists (e.g. VOLTME)
        if (!nameVal && descVal) {
          nameVal = descVal;
          // Find notes column
          let notesIdx = -1;
          for (let c = range.s.c; c <= range.e.c; c++) {
            const headerCell = sheet[xlsx.utils.encode_cell({ c, r: headerRowIndex })];
            const headerVal = headerCell ? String(headerCell.v) : '';
            if (headerVal && notesPatterns.some(p => headerVal.toLowerCase().includes(p))) {
              notesIdx = c;
              break;
            }
          }
          if (notesIdx !== -1 && notesIdx !== colIndices.description) {
            const notesCell = sheet[xlsx.utils.encode_cell({ c: notesIdx, r })];
            descVal = notesCell ? notesCell.v : '';
          } else {
            descVal = '';
          }
        }

        if (!nameVal || String(nameVal).trim() === '') continue;

        // Price parser
        const priceRaw = getVal(colIndices.price);
        let price = 0;
        if (priceRaw !== null && priceRaw !== undefined) {
          const priceCleaned = String(priceRaw).replace(/[^\d.]/g, '');
          price = parseFloat(priceCleaned) || 0;
        }

        // Category
        const categoryRaw = getVal(colIndices.category) || 'General';
        const categoryVal = categoryRaw ? String(categoryRaw).trim() : 'General';

        // Specifications
        let specsObj = {};
        const specsRaw = getVal(colIndices.specifications);
        if (specsRaw) {
          try {
            specsObj = typeof specsRaw === 'object' ? specsRaw : JSON.parse(String(specsRaw));
          } catch (e) {
            String(specsRaw).split(',').forEach(part => {
              const idx = part.indexOf(':');
              if (idx !== -1) {
                const k = part.substring(0, idx).trim();
                const v = part.substring(idx + 1).trim();
                if (k && v) specsObj[k] = v;
              }
            });
          }
        }
        const specsJson = JSON.stringify(specsObj);

        // ImageURLs text (fallback)
        const imageRaw = getVal(colIndices.imageUrls) || '';
        const imageString = imageRaw ? String(imageRaw).trim() : '';

        const Name = String(nameVal).trim();
        const Code = String(codeVal).trim();
        const Category = categoryVal;
        const Description = descVal ? String(descVal).trim() : '';

        // Upsert Product by Code
        let product = await db.get('SELECT id FROM products WHERE code = ?', [Code]);
        let productId;
        
        if (product) {
          productId = product.id;
          await db.run(
            `UPDATE products 
             SET brand_id = ?, name = ?, price = ?, description = ?, category = ?, specifications = ?
             WHERE id = ?`,
            [brandId, Name, price, Description, Category, specsJson, productId]
          );
        } else {
          const pResult = await db.run(
            `INSERT INTO products (brand_id, name, code, price, description, category, specifications)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [brandId, Name, Code, price, Description, Category, specsJson]
          );
          productId = pResult.lastID;
        }
        productsCreatedOrUpdated++;
        
        // Handle images (if the excel contains image urls/paths, or if we extract zip drawings!)
        if (imageString) {
          await db.run('DELETE FROM product_images WHERE product_id = ?', [productId]);
          const urls = imageString.split(',').map(url => url.trim()).filter(Boolean);
          for (let i = 0; i < urls.length; i++) {
            await db.run(
              'INSERT INTO product_images (product_id, image_url, is_primary) VALUES (?, ?, ?)',
              [productId, urls[i], i === 0 ? 1 : 0]
            );
          }
        } else if (rowImages[r]) {
          try {
            const entry = rowImages[r];
            const imageUrl = await saveFileBuffer(entry.getData(), entry.entryName);
            
            await db.run('DELETE FROM product_images WHERE product_id = ?', [productId]);
            await db.run(
              'INSERT INTO product_images (product_id, image_url, is_primary) VALUES (?, ?, ?)',
              [productId, imageUrl, 1]
            );
          } catch (imgErr) {
            console.error('Failed to save extracted Excel image:', imgErr);
          }
        }
      }
      sheetIdx++;
    }
    
    return success(res, { brandsCreated, productsCreatedOrUpdated }, 'Excel import processed successfully');
  } catch (err) {
    return error(res, err.message);
  }
});

// Start Express server locally or initialize for Cloud Function
if (!process.env.K_SERVICE && !process.env.FUNCTIONS_EMULATOR) {
  app.listen(PORT, async () => {
    console.log(`Server is running on port ${PORT}`);
    try {
      await initDb();
      console.log('SQLite database initialized successfully');
    } catch (err) {
      console.error('Database initialization failed:', err);
    }
  });
} else {
  initDb().catch(err => console.error('Database initialization failed in Cloud Function:', err));
}

// Export Cloud Function for Firebase v2
export const api = onRequest({ cors: true, timeoutSeconds: 300, memory: '1GiB' }, app);
