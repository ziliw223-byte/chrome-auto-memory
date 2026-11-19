// Verified existing owner evidence: channel book row -> read-only add-page hidden row[admin_id].
export function extractDzOwner(html) {
  const match = String(html).match(/name=["']row\[admin_id\]["'][^>]*value=["'](\d+)["']/i) || String(html).match(/value=["'](\d+)["'][^>]*name=["']row\[admin_id\]["']/i);
  return match ? match[1] : '';
}
export function assertDzOwner(actual, expected = '') {
  if (!/^\d+$/.test(String(actual || ''))) throw new Error('dz-owner-unavailable');
  if (expected && String(actual) !== String(expected)) throw new Error('dz-owner-mismatch');
  return String(actual);
}
export async function readDzOwner(ev, { expectedId = '', bookId = '' } = {}) {
  const reply = await ev(`(async()=>{
    if(location.origin!=='https://admin.wqxsw.com'||/login/i.test(location.pathname))throw Error('dz-owner-origin');
    const ownerOf=${extractDzOwner.toString()};
    let book=${JSON.stringify(String(bookId || ''))};
    if(!book){
      for(const section of ['channelindex','index']){
        const r=await fetch('/admin/bookshort/book/'+section+'?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D',{credentials:'include',headers:{'X-Requested-With':'XMLHttpRequest'}});
        if(r.status!==200||new URL(r.url||location.href).origin!==location.origin)throw Error('dz-owner-book-http');
        let j;try{j=JSON.parse(await r.text())}catch{throw Error('dz-owner-book-not-json')}
        if(!j||!Array.isArray(j.rows))throw Error('dz-owner-book-shape');
        book=String(j.rows[0]?.bookId||'');if(book)break;
      }
    }
    if(!book)throw Error('dz-owner-no-book-evidence');
    const r=await fetch('/admin/referral/referral/add?book_id='+encodeURIComponent(book)+'&chapter_id=1',{credentials:'include'});
    if(r.status!==200||new URL(r.url||location.href).origin!==location.origin)throw Error('dz-owner-add-http');
    return {adminId:ownerOf(await r.text())};
  })()`);
  return { adminId: assertDzOwner(reply?.adminId, expectedId) };
}
