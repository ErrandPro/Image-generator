const express = require('express');
const sharp = require('sharp');
const fetch = require('node-fetch');

const app = express();
app.use(express.json({ limit: '10mb' }));

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'assets';

const imageCache = {};

async function fetchBase64(url) {
  if (imageCache[url]) return imageCache[url];
  const response = await fetch(url);
  const buffer = await response.buffer();
  const contentType = response.headers.get('content-type') || 'image/png';
  const base64 = 'data:' + contentType + ';base64,' + buffer.toString('base64');
  imageCache[url] = base64;
  return base64;
}

async function uploadToSupabase(pngBuffer, filename) {
  const path = 'generated/' + filename;
  const uploadUrl = SUPABASE_URL + '/storage/v1/object/' + SUPABASE_BUCKET + '/' + path;
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + SUPABASE_SERVICE_KEY,
      'apikey': SUPABASE_SERVICE_KEY,
      'Content-Type': 'image/png',
      'x-upsert': 'true'
    },
    body: pngBuffer
  });
  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error('Supabase upload failed: ' + errText);
  }
  return SUPABASE_URL + '/storage/v1/object/public/' + SUPABASE_BUCKET + '/' + path;
}

function escapeXml(str) {
  return String(str).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
}

function wrapText(text, maxWidth, fontSize) {
  var avgCharWidth = fontSize * 0.55;
  var maxChars = Math.floor(maxWidth / avgCharWidth);
  var words = text.split(' ');
  var lines = [];
  var currentLine = '';
  for (var i = 0; i < words.length; i++) {
    var word = words[i];
    var testLine = currentLine.length === 0 ? word : currentLine + ' ' + word;
    if (testLine.length > maxChars && currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine.length > 0) { lines.push(currentLine); }
  return lines;
}

async function buildBackground(bgStyle, bgColor, bgImageUrl, width, height) {
  if (bgStyle === 'photo' && bgImageUrl) {
    var base64 = await fetchBase64(bgImageUrl);
    return '<image href="' + base64 + '" x="0" y="0" width="' + width + '" height="' + height + '" preserveAspectRatio="xMidYMid slice" />'
      + '<rect width="' + width + '" height="' + height + '" fill="rgba(0,0,0,0.45)" />';
  }
  if (bgStyle === 'gradient') {
    var color = bgColor || '#1a2744';
    return '<defs>'
      + '<linearGradient id="bg_grad" x1="0" y1="0" x2="1" y2="1">'
      + '<stop offset="0%" stop-color="' + color + '" />'
      + '<stop offset="100%" stop-color="#000000" stop-opacity="0.85" />'
      + '</linearGradient>'
      + '</defs>'
      + '<rect width="' + width + '" height="' + height + '" fill="url(#bg_grad)" />';
  }
  return '<rect width="' + width + '" height="' + height + '" fill="' + (bgColor || '#1a2744') + '" />';
}

// ─── POST /render ─── Instagram carousel slide (1080x1080)
app.post('/render', async function(req, res) {
  try {
    var body = req.body;
    var svg = body.svg;
    var imageUrls = body.imageUrls || [];
    var filename = body.filename || ('slide-' + Date.now() + '.png');

    for (var i = 0; i < imageUrls.length; i++) {
      var base64 = await fetchBase64(imageUrls[i]);
      svg = svg.split(imageUrls[i]).join(base64);
    }

    var pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    var publicUrl = await uploadToSupabase(pngBuffer, filename);
    res.json({ url: publicUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /render-quote ─── Quote card (1080x1080)
// Body: { quote, author, bgStyle ('solid'|'gradient'|'photo'), bgColor, bgImageUrl,
//         textColor, accentColor, logoUrl, brandName, filename }
app.post('/render-quote', async function(req, res) {
  try {
    var b = req.body;
    var width = 1080;
    var height = 1080;
    var textColor = b.textColor || '#ffffff';
    var accentColor = b.accentColor || '#F5C518';
    var quote = escapeXml(b.quote || '');
    var author = escapeXml(b.author || '');
    var brandName = escapeXml(b.brandName || '');
    var filename = b.filename || ('quote-' + Date.now() + '.png');

    var bg = await buildBackground(b.bgStyle || 'solid', b.bgColor || '#1a2744', b.bgImageUrl, width, height);

    var quoteLines = wrapText(quote, 880, 58);
    var lineHeight = 88;
    var blockHeight = quoteLines.length * lineHeight;
    var startY = (height / 2) - (blockHeight / 2) - 40;
    var quoteTextSvg = '';
    for (var i = 0; i < quoteLines.length; i++) {
      var y = startY + (i * lineHeight) + 58;
      quoteTextSvg += '<text x="540" y="' + y + '" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="58" fill="' + textColor + '">' + quoteLines[i] + '</text>';
    }

    var authorY = startY + blockHeight + 100;
    var logoSvg = '';
    if (b.logoUrl) {
      var logoBase64 = await fetchBase64(b.logoUrl);
      logoSvg = '<image href="' + logoBase64 + '" x="80" y="994" width="130" height="44" />';
    }

    var svg = '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
      + bg
      + '<text x="80" y="160" font-family="Georgia, serif" font-size="120" fill="' + accentColor + '" opacity="0.4">"</text>'
      + quoteTextSvg
      + '<rect x="440" y="' + (authorY - 10) + '" width="200" height="3" fill="' + accentColor + '" />'
      + '<text x="540" y="' + (authorY + 40) + '" text-anchor="middle" font-family="Arial, sans-serif" font-size="30" fill="' + textColor + '" opacity="0.8" letter-spacing="2">' + author + '</text>'
      + '<line x1="80" y1="975" x2="1000" y2="975" stroke="rgba(255,255,255,0.15)" stroke-width="1" />'
      + logoSvg
      + '<text x="1000" y="1022" text-anchor="end" font-family="Arial, sans-serif" font-size="22" fill="' + textColor + '" opacity="0.6" letter-spacing="1">' + brandName + '</text>'
      + '</svg>';

    var pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    var publicUrl = await uploadToSupabase(pngBuffer, filename);
    res.json({ url: publicUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /render-story ─── Instagram / TikTok story (1080x1920)
// Body: { headline, subtext, bgStyle, bgColor, bgImageUrl, textColor, accentColor,
//         logoUrl, brandName, cta, filename }
app.post('/render-story', async function(req, res) {
  try {
    var b = req.body;
    var width = 1080;
    var height = 1920;
    var textColor = b.textColor || '#ffffff';
    var accentColor = b.accentColor || '#F5C518';
    var headline = escapeXml(b.headline || '');
    var subtext = escapeXml(b.subtext || '');
    var brandName = escapeXml(b.brandName || '');
    var cta = escapeXml(b.cta || '');
    var filename = b.filename || ('story-' + Date.now() + '.png');

    var bg = await buildBackground(b.bgStyle || 'solid', b.bgColor || '#1a2744', b.bgImageUrl, width, height);

    var headlineLines = wrapText(headline, 880, 72);
    var lineHeight = 108;
    var startY = 820;
    var headlineSvg = '';
    for (var i = 0; i < headlineLines.length; i++) {
      var y = startY + (i * lineHeight);
      headlineSvg += '<text x="80" y="' + y + '" font-family="Georgia, serif" font-style="italic" font-size="72" fill="' + textColor + '">' + headlineLines[i] + '</text>';
    }

    var subtextLines = wrapText(subtext, 880, 38);
    var subtextStartY = startY + (headlineLines.length * lineHeight) + 60;
    var subtextSvg = '';
    for (var j = 0; j < subtextLines.length; j++) {
      var sy = subtextStartY + (j * 58);
      subtextSvg += '<text x="80" y="' + sy + '" font-family="Arial, sans-serif" font-size="38" fill="' + textColor + '" opacity="0.8">' + subtextLines[j] + '</text>';
    }

    var ctaSvg = '';
    if (cta) {
      var ctaY = subtextStartY + (subtextLines.length * 58) + 80;
      var ctaWidth = cta.length * 22 + 100;
      ctaSvg = '<rect x="80" y="' + (ctaY - 44) + '" width="' + ctaWidth + '" height="72" rx="36" fill="' + accentColor + '" />'
        + '<text x="' + (80 + 50) + '" y="' + (ctaY + 10) + '" font-family="Arial, sans-serif" font-weight="bold" font-size="32" fill="#1a2744">' + cta + '</text>';
    }

    var logoSvg = '';
    if (b.logoUrl) {
      var logoBase64 = await fetchBase64(b.logoUrl);
      logoSvg = '<image href="' + logoBase64 + '" x="80" y="1820" width="130" height="44" />';
    }

    var svg = '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
      + bg
      + '<rect x="80" y="760" width="80" height="4" fill="' + accentColor + '" />'
      + headlineSvg
      + subtextSvg
      + ctaSvg
      + '<line x1="80" y1="1800" x2="1000" y2="1800" stroke="rgba(255,255,255,0.15)" stroke-width="1" />'
      + logoSvg
      + '<text x="1000" y="1848" text-anchor="end" font-family="Arial, sans-serif" font-size="26" fill="' + textColor + '" opacity="0.6" letter-spacing="1">' + brandName + '</text>'
      + '</svg>';

    var pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    var publicUrl = await uploadToSupabase(pngBuffer, filename);
    res.json({ url: publicUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /render-thumbnail ─── YouTube / blog thumbnail (1280x720)
// Body: { title, subtitle, bgStyle, bgColor, bgImageUrl, textColor, accentColor,
//         logoUrl, brandName, filename }
app.post('/render-thumbnail', async function(req, res) {
  try {
    var b = req.body;
    var width = 1280;
    var height = 720;
    var textColor = b.textColor || '#ffffff';
    var accentColor = b.accentColor || '#F5C518';
    var title = escapeXml(b.title || '');
    var subtitle = escapeXml(b.subtitle || '');
    var brandName = escapeXml(b.brandName || '');
    var filename = b.filename || ('thumb-' + Date.now() + '.png');

    var bg = await buildBackground(b.bgStyle || 'gradient', b.bgColor || '#1a2744', b.bgImageUrl, width, height);

    var titleLines = wrapText(title, 1000, 80);
    var lineHeight = 110;
    var totalHeight = titleLines.length * lineHeight;
    var startY = (height / 2) - (totalHeight / 2) - 40;
    var titleSvg = '';
    for (var i = 0; i < titleLines.length; i++) {
      var y = startY + (i * lineHeight) + 80;
      titleSvg += '<text x="80" y="' + y + '" font-family="Georgia, serif" font-weight="bold" font-size="80" fill="' + textColor + '">' + titleLines[i] + '</text>';
    }

    var subtitleY = startY + totalHeight + 120;
    var subtitleSvg = subtitle
      ? '<text x="80" y="' + subtitleY + '" font-family="Arial, sans-serif" font-size="36" fill="' + textColor + '" opacity="0.75">' + subtitle + '</text>'
      : '';

    var logoSvg = '';
    if (b.logoUrl) {
      var logoBase64 = await fetchBase64(b.logoUrl);
      logoSvg = '<image href="' + logoBase64 + '" x="80" y="640" width="110" height="38" />';
    }

    var svg = '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
      + bg
      + '<rect x="80" y="' + (startY - 20) + '" width="60" height="4" fill="' + accentColor + '" />'
      + titleSvg
      + subtitleSvg
      + logoSvg
      + '<text x="1200" y="680" text-anchor="end" font-family="Arial, sans-serif" font-size="22" fill="' + textColor + '" opacity="0.5" letter-spacing="1">' + brandName + '</text>'
      + '</svg>';

    var pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    var publicUrl = await uploadToSupabase(pngBuffer, filename);
    res.json({ url: publicUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/health', function(req, res) { res.send('ok'); });

const PORT = process.env.PORT || 3000;
app.listen(PORT, function() { console.log('listening on ' + PORT); });
