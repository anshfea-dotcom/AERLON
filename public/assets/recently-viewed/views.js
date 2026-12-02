// Shared by the rail and its image endpoint so a gallery slot always refers to the same photo.
function arvViews(product) {
  const source = image => typeof image === 'string' ? image : image?.url || image?.src || '';
  const gallery = (Array.isArray(product.images) ? product.images : []).map(image => ({
    url: source(image), label: [image?.view, image?.role, image?.alt, source(image).split('?')[0].split('/').pop()].filter(Boolean).join(' ')
  }));
  const tagged = pattern => gallery.find(image => pattern.test(image.label))?.url;
  // Legacy gallery URLs have no view labels. Use verified front photos only while both original URLs still match.
  const legacyFront = {
    "https://i.ibb.co/0jrYvRGw/file-00000000cefc8211bce30e199b651441.png": "https://i.ibb.co/p6Bh3gD2/file-00000000a830821195cad88f298f4c97.png",
    "https://i.ibb.co/0j4jXz7H/file-00000000c838821188feda8d411b9af6.png": "https://i.ibb.co/DPL8ksnH/file-000000003cc882119f3f65ad926338a7.png",
    "https://i.ibb.co/hF4czFCD/file-00000000d018820bae7961b89cb2a303.png": "https://i.ibb.co/1tyM0QWN/file-000000009c248212919de82a233d2a01.png",
    "https://i.ibb.co/ycwJNJ63/file-000000003d64820bb51ddc2cb447feb9.png": "https://i.ibb.co/SDsWjQc6/file-00000000c3b8821195dd3a5709627b68.png",
    "https://i.ibb.co/4ZwqgSsq/file-0000000046b481fa9167da48c184870d.png": "https://i.ibb.co/TMn1qgQY/file-000000002628820ba03dacddaddee626.png",
    "https://i.ibb.co/qLJwSjws/file-000000004334821196ae94bfa42bc1e4.png": "https://i.ibb.co/wFbCG67q/file-000000006a508207b8d2418dbf3d1016.png",
    "https://i.ibb.co/5WNxdLCT/file-0000000082108210b0a02f4a745f4e3c.png": "https://i.ibb.co/KzhCDvgD/file-000000006a088210b2eef4ec1521f66b.png",
    "https://i.ibb.co/Ld01MwC4/file-00000000eaf882109fb73d68380a2694.png": "https://i.ibb.co/ynMydpw8/file-00000000eeb08210bb4206ea9c3006ed.png",
    "https://i.ibb.co/zTT3YPPd/file-0000000084a082108395f4f60bed2e5e.png": "https://i.ibb.co/fVNFPqZH/file-00000000c31882109e0ce670b7fb5e66.png",
    "https://i.ibb.co/fBgK1hK/file-00000000f53c8210a386bc98ca3615ab.png": "https://i.ibb.co/v6JWp8dR/file-000000004bb0821095720d79ab6a3324.png"
}[product.image];
  const verified = gallery.some(entry => entry.url === legacyFront) ? legacyFront : undefined;
  const front = source(product.frontImage) || tagged(/(?:^|[^a-z])front(?:[^a-z]|$)/i) || verified || source(product.image) || gallery[0]?.url || '';
  const side = source(product.sideImage) || tagged(/(?:^|[^a-z])(side|profile)(?:[^a-z]|$)/i) || '';
  return {front, side: side !== front ? side : ''};
}
if (typeof module !== 'undefined') module.exports = arvViews;
