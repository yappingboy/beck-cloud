// BeckCloud Image Editor — canvas wiring.
//
// Card 6ef2d12d (edge CSP follow-up of 5b9edc12): this code used to be an
// inline <script> in index.html. Edge CSP is `script-src 'self'`, which
// refuses inline scripts, so the page rendered and never worked. Served as a
// same-origin file with <script src="/app.js" defer>; fabric.js is vendored
// at /vendor/fabric.min.js (previously cdn.jsdelivr.net, also CSP-refused).
// Both load with defer, so they execute in document order after parsing and
// `fabric` exists before this file runs.

const canvas = new fabric.Canvas('canvas', { width: 800, height: 600 });

document.getElementById('fileInput').addEventListener('change', function(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(event) {
    fabric.Image.fromURL(event.target.result, function(img) {
      canvas.clear();
      canvas.setWidth(img.width > 1200 ? 1200 : img.width);
      canvas.setHeight(img.height > 900 ? 900 : img.height);
      img.scaleToWidth(canvas.width);
      img.scaleToHeight(canvas.height);
      canvas.setBackgroundImage(img, canvas.renderAll.bind(canvas));
      document.getElementById('resizeW').value = Math.round(img.width * img.scaleX);
      document.getElementById('resizeH').value = Math.round(img.height * img.scaleY);
    });
  };
  reader.readAsDataURL(file);
});

document.getElementById('saveBtn').addEventListener('click', async () => {
  const dataURL = canvas.toDataURL({ format: 'png' });
  const base64 = dataURL.split(',')[1];
  await fetch('/api/v1/editor/save', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ data: base64, format: 'png' })
  });
  alert('Image saved!');
});

document.getElementById('downloadBtn').addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = 'image.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
});

document.getElementById('rotateLeft').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj) obj.rotate(obj.angle - 90);
  canvas.renderAll();
});

document.getElementById('rotateRight').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj) obj.rotate(obj.angle + 90);
  canvas.renderAll();
});

document.getElementById('flipH').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj) { obj.flipX = !obj.flipX; canvas.renderAll(); }
});

document.getElementById('flipV').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj) { obj.flipY = !obj.flipY; canvas.renderAll(); }
});

document.getElementById('resizeBtn').addEventListener('click', () => {
  const w = parseInt(document.getElementById('resizeW').value) || 800;
  const h = parseInt(document.getElementById('resizeH').value) || 600;
  canvas.setWidth(w);
  canvas.setHeight(h);
  canvas.renderAll();
});

document.getElementById('grayscaleBtn').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj && obj.type === 'image') {
    obj.filters.push(new fabric.Image.filters.Grayscale());
    obj.applyFilters();
    canvas.renderAll();
  }
});

document.getElementById('sepiaBtn').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj && obj.type === 'image') {
    obj.filters.push(new fabric.Image.filters.Sepia());
    obj.applyFilters();
    canvas.renderAll();
  }
});

document.getElementById('invertBtn').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj && obj.type === 'image') {
    obj.filters.push(new fabric.Image.filters.Invert());
    obj.applyFilters();
    canvas.renderAll();
  }
});

document.getElementById('clearFiltersBtn').addEventListener('click', () => {
  const obj = canvas.getActiveObject();
  if (obj && obj.type === 'image') {
    obj.filters = [];
    obj.applyFilters();
    canvas.renderAll();
  }
});

document.getElementById('addTextBtn').addEventListener('click', () => {
  const text = document.getElementById('textContent').value;
  if (!text) return;
  const fontSize = parseInt(document.getElementById('fontSize').value) || 24;
  const t = new fabric.Text(text, { left: 50, top: 50, fontSize, fill: '#ffffff' });
  canvas.add(t);
  canvas.setActiveObject(t);
  canvas.renderAll();
});

document.getElementById('setBgBtn').addEventListener('click', () => {
  const color = document.getElementById('bgColor').value;
  canvas.setBackgroundColor(color, canvas.renderAll.bind(canvas));
});
