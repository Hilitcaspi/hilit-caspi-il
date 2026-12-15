/** Print only a saved product in an isolated srcdoc, never the bearer URL or forms. */
export async function printClickMapProduct(
  product: HTMLElement
): Promise<void> {
  const clone = product.cloneNode(true) as HTMLElement;
  // User-supplied text stays text; never include a copied bearer or personal URL.
  const nodes = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = nodes.nextNode()))
    node.textContent = (node.textContent ?? "")
      .replace(/https?:\/\/[^\s<>]+/gi, "[קישור אישי]")
      .replace(/\b[a-f0-9]{64}\b/gi, "[קישור אישי]");
  const frame = document.createElement("iframe");
  frame.title = "תוצר מפת קליק להדפסה";
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.referrerPolicy = "no-referrer";
  frame.style.cssText =
    "position:fixed;width:1px;height:1px;left:-10000px;top:0;border:0";
  const css = `@page{size:A4;margin:16mm}*{box-sizing:border-box}html{direction:rtl}body{font:12pt Arial,sans-serif;color:#191265;background:#fff;margin:0}h1{font-size:25pt;line-height:1.3}h2{font-size:17pt;margin:20pt 0 8pt;break-after:avoid}h3{font-size:13pt;break-after:avoid}p,dd,li{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}section{margin:12pt 0}header{background:#f3eef8;padding:16pt;border-radius:12pt}ul{list-style:none;padding:0}li{padding:8pt 10pt;margin:7pt 0;border:1px solid #ddd5e8;border-radius:7pt;break-inside:avoid}dl>div{display:inline-block;vertical-align:top;min-width:40%;max-width:100%;padding:5pt 0}dt{font-size:10pt;color:#665a77}dd{margin:0}img{width:76pt;height:76pt;object-fit:cover;border-radius:12pt;float:left;margin:0 12pt 12pt 0}svg{display:none}footer{border-top:1px solid #ddd5e8;margin-top:18pt;padding-top:8pt;font-size:9pt;color:#665a77}article>header{margin-top:12pt}button,input,textarea,summary{display:none}a{color:inherit;text-decoration:none}`;
  const loaded = new Promise<void>((resolve, reject) => {
    frame.onload = () => resolve();
    frame.onerror = () => reject(new Error("הדף להדפסה לא נטען"));
  });
  frame.srcdoc = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>מפת הקליק האישית</title><style>${css}</style></head><body>${clone.innerHTML}</body></html>`;
  document.body.appendChild(frame);
  try {
    await loaded;
    if (!frame.contentWindow || !frame.contentDocument)
      throw new Error("הדף להדפסה לא זמין");
    const images = Array.from(frame.contentDocument.images);
    await Promise.race([
      Promise.all(
        images.map(image =>
          image.complete
            ? Promise.resolve()
            : new Promise<void>(resolve => {
                image.onload = () => resolve();
                image.onerror = () => resolve();
              })
        )
      ),
      new Promise(resolve => window.setTimeout(resolve, 5000)),
    ]);
    frame.contentWindow.addEventListener("afterprint", () => frame.remove(), {
      once: true,
    });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    // Some mobile browsers omit afterprint. Keep the preview alive long enough.
    window.setTimeout(() => frame.remove(), 300000);
  } catch (error) {
    frame.remove();
    throw error;
  }
}
