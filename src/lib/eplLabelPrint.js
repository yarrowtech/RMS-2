/**
 * eplLabelPrint.js — raw EPL2 label generation + WebUSB printing.
 *
 * WHY THIS EXISTS: Barcodestickerprint.jsx's existing "Print" button goes
 * through the browser's native print dialog (window.print()), which hands
 * control to whatever print driver is installed on THAT machine. Across
 * Raphaaa's 5 till PCs this produced visibly different output per device --
 * different margins/scale/paper-size settings in each machine's driver can
 * silently stretch the barcode's bars out of their correct module width,
 * which is also why some printed labels don't scan at all even though they
 * look fine on screen.
 *
 * This module bypasses that entirely: it generates raw EPL2 printer
 * commands (the language Zebra/ZDesigner-driver thermal printers like the
 * GT800 understand natively) and sends the bytes straight to the printer
 * over WebUSB (navigator.usb) -- no OS print spooler, no driver, no print
 * dialog. Every till that prints the same EPL bytes gets pixel-identical
 * output, regardless of that machine's own driver configuration.
 *
 * CAVEAT -- NEEDS A HARDWARE PILOT: EPL2's text/barcode command parameters
 * (font index, barcode type code, dot positions) are implemented here per
 * the standard EPL2 command set, but exact behavior can vary slightly by
 * printer firmware. This has NOT been validated against a physical GT800 --
 * print one test label, scan it with the till's real scanner, and adjust
 * EPL_FONT/barcode "type" below if the layout or scan result is off before
 * rolling out to all 5 printers.
 */

// Zebra/EPL thermal printers in this fleet are 203 dpi (confirmed by the
// "ZDesigner GT800 (EPL)" driver name already used for the browser-print
// path). EPL positions/sizes are all in dots, not mm -- this is the one
// conversion factor everything below is built on.
const DOTS_PER_MM = 203 / 25.4;
const mm = (value) => Math.round(value * DOTS_PER_MM);

// EPL2 built-in font indices (1-5 are the standard resident bitmap fonts;
// higher = bigger). Paired with a horizontal/vertical multiplier (1-9) for
// finer size control, mirroring how the HTML path scales text continuously
// via `scale` -- EPL can only step through discrete font+multiplier
// combinations, so sizes are the closest achievable match, not identical.
function eplFontFor(px) {
  if (px >= 13) return { font: 3, mult: 1 };
  if (px >= 11) return { font: 2, mult: 1 };
  if (px >= 8.5) return { font: 1, mult: 1 };
  return { font: 1, mult: 1 };
}

function escapeEplText(value = "") {
  // EPL text is wrapped in double quotes with no escape sequence of its own
  // -- strip quotes/backslashes rather than risk breaking the command line.
  return String(value).replace(/["\\]/g, "");
}

/**
 * Builds one label's EPL2 command block at a given top-left (x0, y0) in
 * dots. Reuses buildLabelRows' already-computed row list (same source of
 * truth the HTML/preview path uses) so the two renderers can never drift
 * apart on WHAT gets printed, only how.
 */
function eplForRows(rows, x0, y0, widthDots) {
  const lines = [];
  let y = y0;
  const lineGap = mm(1.2);

  for (const row of rows) {
    if (row.kind === "image") {
      const bc = row.bc || "";
      if (bc) {
        const barHeight = mm(9);
        // Barcode type "3" = Code 128 (auto subset) in EPL2's B command --
        // matches the CODE128 symbology the HTML path already prints.
        // Narrow/wide bar width in dots: 2/2 is EPL's standard "medium"
        // density, matched to the 203dpi printhead. B/N at 8th position =
        // human-readable line; printed as its own A command below instead
        // (same split the HTML path already uses), so "N" (no) here.
        lines.push(`B${x0},${y},0,3,2,2,${barHeight},N,"${escapeEplText(bc)}"`);
        y += barHeight + mm(1);
        const { font, mult } = eplFontFor(8);
        lines.push(`A${x0},${y},0,${font},${mult},${mult},N,"${escapeEplText(bc)}"`);
        y += mm(3) + lineGap;
      } else {
        y += mm(9) + lineGap;
      }
      continue;
    }
    const sizePx = { hero: 11, bold: 8.5, designAging: 8.5, price: 13, extra: 7.2, banner: 7 }[row.kind] || 8;
    const { font, mult } = eplFontFor(sizePx);
    let text = "";
    if (row.kind === "designAging" || row.kind === "price") {
      const left  = row.pair ? row.leftVal : (!row.isRightSlot ? row.value : "");
      const right = row.pair ? row.rightVal : (row.isRightSlot ? row.value : "");
      text = [left, right].filter(Boolean).join("   ");
    } else if (row.kind === "extra") {
      text = `${row.extraLabel}: ${row.value}`;
    } else {
      text = row.value;
    }
    if (text) {
      lines.push(`A${x0},${y},0,${font},${mult},${mult},N,"${escapeEplText(text)}"`);
    }
    y += mm(sizePx * 0.4) + lineGap;
  }
  return lines;
}

/**
 * Builds the full EPL2 job (one or more labels, honoring perRow/copies) for
 * a print batch -- the raw-byte equivalent of buildPrintHTML in
 * Barcodestickerprint.jsx.
 *
 * @param printItems   flat array of items already expanded for copies (same
 *                      shape handlePrint builds today)
 * @param buildRowsFor  (item) => rows, i.e. (item) => buildLabelRows(templateFields, labelFields(item), store)
 * @param labelWidthMm / labelHeightMm / gapMm / perRow  physical roll dimensions in mm
 */
export function buildEplJob(printItems, buildRowsFor, { labelWidthMm, labelHeightMm, gapMm, perRow }) {
  const widthDots = mm(labelWidthMm);
  const heightDots = mm(labelHeightMm);
  const gapDots = mm(gapMm);
  const perPage = perRow === 2 ? 2 : 1;
  const pageWidthDots = perPage === 2 ? widthDots * 2 + gapDots : widthDots;

  const blocks = [];
  for (let i = 0; i < printItems.length; i += perPage) {
    const group = printItems.slice(i, i + perPage);
    const commands = ["N", `q${pageWidthDots}`, `Q${heightDots},24`];
    group.forEach((item, col) => {
      const x0 = col === 0 ? mm(1.5) : widthDots + gapDots + mm(1.5);
      const rows = buildRowsFor(item);
      commands.push(...eplForRows(rows, x0, mm(1.5), widthDots));
    });
    commands.push("P1");
    blocks.push(commands.join("\n"));
  }
  return blocks.join("\n") + "\n";
}

/* ── WebUSB transport ──────────────────────────────────────────────────
 * No vendor/product ID filter -- these 5 printers' exact USB IDs aren't
 * known from here, and an overly-narrow filter would just hide the real
 * device from the browser's picker. The user picks their printer once per
 * till; the browser remembers that grant (navigator.usb.getDevices() below
 * lists it silently on future visits, no re-prompt). */

export async function requestPrinterDevice() {
  if (!navigator.usb) {
    throw new Error("WebUSB isn't available in this browser. Use Chrome or Edge on this till.");
  }
  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const iface = device.configuration.interfaces[0];
  await device.claimInterface(iface.interfaceNumber);
  return device;
}

/** Previously-granted printers this browser already has permission for --
 * lets the UI silently reconnect without prompting again on every visit. */
export async function getRememberedPrinters() {
  if (!navigator.usb) return [];
  return navigator.usb.getDevices();
}

export async function openRememberedPrinter(device) {
  await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const iface = device.configuration.interfaces[0];
  await device.claimInterface(iface.interfaceNumber);
  return device;
}

function findOutEndpoint(device) {
  for (const iface of device.configuration.interfaces) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === "out");
      if (ep) return { endpointNumber: ep.endpointNumber, interfaceNumber: iface.interfaceNumber };
    }
  }
  throw new Error("No USB OUT endpoint found on this device -- is it actually the label printer?");
}

export async function sendEplToDevice(device, eplText) {
  const { endpointNumber } = findOutEndpoint(device);
  const bytes = new TextEncoder().encode(eplText);
  // Thermal printers' USB buffers are small -- send in chunks so a large
  // batch (many labels) can't overrun it in one transfer.
  const CHUNK = 4096;
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    const chunk = bytes.slice(offset, offset + CHUNK);
    const result = await device.transferOut(endpointNumber, chunk);
    if (result.status !== "ok") {
      throw new Error(`USB transfer failed (status: ${result.status}) at byte ${offset}.`);
    }
  }
}

/* ── Local print-agent transport (Option B) ─────────────────────────────
 * On Windows, a USB label printer that already has a normal Windows driver
 * installed (which every till here does -- "ZDesigner GT800 (EPL)") keeps
 * an exclusive claim on the USB interface, so WebUSB's device.open() often
 * fails with "Access denied" -- confirmed live on this fleet's hardware.
 * Rather than require replacing that driver binding (via Zadig) on all 5
 * tills, label_print_agent/print_agent.py is a small local HTTP server the
 * till runs once in the background; it hands the same EPL bytes to
 * Windows' EXISTING print queue as a RAW job (no GDI rendering, so still
 * pixel-identical across tills), sidestepping the USB claim entirely. */

const DEFAULT_AGENT_URL = "http://127.0.0.1:9100";

export async function getAgentPrinters(agentUrl = DEFAULT_AGENT_URL) {
  const res = await fetch(`${agentUrl}/printers`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "Could not list printers from the local agent.");
  return body.printers || [];
}

export async function sendEplToLocalAgent(eplText, printerName, agentUrl = DEFAULT_AGENT_URL) {
  let res;
  try {
    res = await fetch(`${agentUrl}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ printerName, eplText }),
    });
  } catch {
    throw new Error("Could not reach the local print agent -- is print_agent.py running on this till?");
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "Local agent print failed.");
  return body;
}
