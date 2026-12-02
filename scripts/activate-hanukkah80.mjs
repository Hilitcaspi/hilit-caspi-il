import mysql from 'mysql2/promise';
import assert from 'node:assert/strict';

// Authorized 2026-12-02: one coupon row only; no checkout, customer or messaging writes.
const CODE = 'HANUKKAH80';
const EXPIRES_AT = Date.parse('2026-12-15T23:59:59.999+02:00');
const APPLY = process.argv.includes('--apply');
assert(process.env.LEGACY_DATABASE_URL, 'LEGACY_DATABASE_URL is required; no fallback is permitted');
const connection = await mysql.createConnection(process.env.LEGACY_DATABASE_URL);
try {
  if (APPLY) await connection.beginTransaction();
  const [rows] = await connection.execute(
    'SELECT id,code,discountPercent,discountAmount,fixedPrice,product,maxUses,usedCount,isActive,expiresAt FROM discount_codes WHERE UPPER(TRIM(code))=?' + (APPLY ? ' FOR UPDATE' : ''), [CODE]);
  assert(rows.length <= 1, 'Ambiguous coupon rows; stop without changes');
  console.log(JSON.stringify({ mode: APPLY ? 'apply' : 'dry-run', code: CODE, existing: rows, intended: { discountPercent: 80, product: 'guide,course', expiresAt: EXPIRES_AT, expiresIsrael: '2026-12-15 23:59:59.999 Asia/Jerusalem' } }));
  if (APPLY) {
    const note = 'חנוכה דצמבר2026:80% למדריך ולקורס בלבד;2/12 עד15/12 כולל שעון ישראל. אישור בעלת העסק2/12.';
    if (rows.length) {
      await connection.execute('UPDATE discount_codes SET code=?,discountPercent=80,discountAmount=NULL,fixedPrice=NULL,product=?,maxUses=NULL,isActive=1,expiresAt=?,note=? WHERE id=?', [CODE, 'guide,course', EXPIRES_AT, note, rows[0].id]);
    } else {
      await connection.execute('INSERT INTO discount_codes (code,discountPercent,discountAmount,fixedPrice,product,maxUses,usedCount,isActive,expiresAt,note,createdAt) VALUES (?,80,NULL,NULL,?,NULL,0,1,?,?,?)', [CODE, 'guide,course', EXPIRES_AT, note, Date.now()]);
    }
    const [verified] = await connection.execute('SELECT code,discountPercent,discountAmount,fixedPrice,product,maxUses,usedCount,isActive,expiresAt FROM discount_codes WHERE code=?', [CODE]);
    assert.equal(verified.length, 1);
    const row = verified[0];
    assert.equal(row.discountPercent, 80);
    assert.equal(row.discountAmount, null);
    assert.equal(row.fixedPrice, null);
    assert.equal(row.product, 'guide,course');
    assert.equal(Number(row.expiresAt), EXPIRES_AT);
    assert.equal(Number(row.isActive), 1);
    assert.equal(row.usedCount, rows[0]?.usedCount ?? 0);
    await connection.commit();
    console.log(JSON.stringify({ verified: true, coupon: row }));
  }
} catch (error) {
  if (APPLY) await connection.rollback();
  // Never print the connection URI or raw provider error payload.
  console.error(error instanceof assert.AssertionError ? error.message : 'Coupon operation failed; no uncommitted changes retained');
  process.exitCode = 1;
} finally {
  await connection.end();
}
