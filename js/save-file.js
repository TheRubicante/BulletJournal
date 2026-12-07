// Getting a file off the device: a normal browser download. Export is PC only, so there is
// no phone share sheet (CLAUDE.md, Decisions, 2026-12-07).
export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
