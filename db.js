import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, 'database.sqlite');

let db = null;

// A wrapper class to expose SQLite-like query interface over PostgreSQL
class PgDbWrapper {
  constructor(pool) {
    this.pool = pool;
  }

  async run(sql, params = []) {
    let index = 1;
    let pgSql = sql.replace(/\?/g, () => `$${index++}`);
    const isInsert = pgSql.trim().toUpperCase().startsWith('INSERT');
    if (isInsert && !pgSql.toUpperCase().includes('RETURNING')) {
      pgSql += ' RETURNING id';
    }
    const res = await this.pool.query(pgSql, params);
    return {
      lastID: isInsert && res.rows && res.rows[0] ? res.rows[0].id : null,
      changes: res.rowCount
    };
  }

  async get(sql, params = []) {
    let index = 1;
    const pgSql = sql.replace(/\?/g, () => `$${index++}`);
    const res = await this.pool.query(pgSql, params);
    return res.rows[0] || null;
  }

  async all(sql, params = []) {
    let index = 1;
    const pgSql = sql.replace(/\?/g, () => `$${index++}`);
    const res = await this.pool.query(pgSql, params);
    return res.rows;
  }

  async exec(sql) {
    let pgSql = sql
      .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'SERIAL PRIMARY KEY')
      .replace(/REAL/g, 'DOUBLE PRECISION')
      .replace(/DATETIME DEFAULT CURRENT_TIMESTAMP/g, 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP')
      .replace(/PRAGMA foreign_keys = ON/gi, 'SELECT 1')
      .replace(/PRAGMA foreign_keys = OFF/gi, 'SELECT 1');
    await this.pool.query(pgSql);
  }
}

export async function getDb() {
  if (db) return db;

  if (process.env.DATABASE_URL) {
    console.log('Connecting to PostgreSQL database via Supabase...');
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: {
        rejectUnauthorized: false // Required for Supabase/Render connections
      }
    });
    db = new PgDbWrapper(pool);
  } else {
    console.log('Connecting to local SQLite database...');
    const sqliteDb = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });
    await sqliteDb.run('PRAGMA foreign_keys = ON');
    db = sqliteDb;
  }

  return db;
}

export async function initDb() {
  const database = await getDb();

  // Create tables using translated schema statements
  await database.exec(`
    CREATE TABLE IF NOT EXISTS brands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      logo TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand_id INTEGER,
      name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      price REAL NOT NULL,
      description TEXT,
      category TEXT,
      specifications TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER,
      image_url TEXT NOT NULL,
      is_primary INTEGER DEFAULT 0,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_version (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version_number INTEGER DEFAULT 1,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Ensure uploads directory exists locally (for local development fallback)
  const uploadsDir = path.join(__dirname, 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  // Seed initial version if empty
  const versionRow = await database.get('SELECT COUNT(*) as count FROM system_version');
  const count = versionRow ? parseInt(versionRow.count || versionRow.COUNT || 0, 10) : 0;
  if (count === 0) {
    await database.run('INSERT INTO system_version (version_number) VALUES (1)');
  }

  // Seed initial brands and products if database is empty
  const brandsRow = await database.get('SELECT COUNT(*) as count FROM brands');
  const brandsCount = brandsRow ? parseInt(brandsRow.count || brandsRow.COUNT || 0, 10) : 0;
  if (brandsCount === 0) {
    const brandSeeds = [
      { name: 'Apple', logo: '/uploads/apple_logo.png' },
      { name: 'Samsung', logo: '/uploads/samsung_logo.png' },
      { name: 'Huawei', logo: '/uploads/huawei_logo.png' }
    ];

    for (const b of brandSeeds) {
      await database.run('INSERT INTO brands (name, logo) VALUES (?, ?)', [b.name, b.logo]);
    }

    const appleRow = await database.get("SELECT id FROM brands WHERE name = 'Apple'");
    const samsungRow = await database.get("SELECT id FROM brands WHERE name = 'Samsung'");
    const huaweiRow = await database.get("SELECT id FROM brands WHERE name = 'Huawei'");

    if (appleRow && samsungRow && huaweiRow) {
      const appleId = appleRow.id;
      const samsungId = samsungRow.id;
      const huaweiId = huaweiRow.id;

      const products = [
        {
          brand_id: appleId,
          name: 'iPhone 15 Pro Max',
          code: 'AP-IP15PM',
          price: 1199,
          description: 'The latest premium Apple smartphone featuring titanium chassis, Action button, and A17 Pro chip.',
          category: 'Smartphones',
          specifications: JSON.stringify({ 'Processor': 'A17 Pro', 'RAM': '8GB', 'Storage': '256GB', 'Screen': '6.7 inches' }),
          images: ['/uploads/iphone15_1.png', '/uploads/iphone15_2.png']
        },
        {
          brand_id: samsungId,
          name: 'Galaxy S24 Ultra',
          code: 'SS-S24U',
          price: 1299,
          description: 'Samsung flagship with advanced Galaxy AI, built-in S-Pen, and a 200MP camera system.',
          category: 'Smartphones',
          specifications: JSON.stringify({ 'Processor': 'Snapdragon 8 Gen 3', 'RAM': '12GB', 'Storage': '512GB', 'Screen': '6.8 inches' }),
          images: ['/uploads/s24_1.png']
        },
        {
          brand_id: huaweiId,
          name: 'Mate 60 Pro',
          code: 'HW-M60P',
          price: 999,
          description: 'Innovative Huawei smartphone featuring satellite connectivity and XMAGE imaging system.',
          category: 'Smartphones',
          specifications: JSON.stringify({ 'Processor': 'Kirin 9000S', 'RAM': '12GB', 'Storage': '512GB', 'Screen': '6.82 inches' }),
          images: ['/uploads/mate60_1.png']
        }
      ];

      for (const p of products) {
        const res = await database.run(
          `INSERT INTO products (brand_id, name, code, price, description, category, specifications)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [p.brand_id, p.name, p.code, p.price, p.description, p.category, p.specifications]
        );
        const productId = res.lastID;
        if (productId) {
          for (let i = 0; i < p.images.length; i++) {
            await database.run(
              `INSERT INTO product_images (product_id, image_url, is_primary) VALUES (?, ?, ?)`,
              [productId, p.images[i], i === 0 ? 1 : 0]
            );
          }
        }
      }
    }
  }
}
