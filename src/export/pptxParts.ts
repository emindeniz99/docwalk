/**
 * The XML of a PowerPoint file (decision 207): every part of the package but
 * the pictures. It is the least a presentation needs (ECMA-376 Part 1,
 * PresentationML) plus notes pages: one master, one layout, one notes master,
 * and a theme for each master, because two masters cannot share one.
 *
 * A heading or a note is hostile input (rule 5). Every string that comes from
 * the document passes through `xmlText`, and no other string here does, so it
 * cannot open an element, a field, a link or a relationship.
 */

export interface PptxSlide {
  title: string;
  notes: readonly string[];
}

/** PowerPoint's widescreen slide, 13.333 by 7.5 in, in EMU (914,400 to the inch). */
const SLIDE = { cx: 12_192_000, cy: 6_858_000 };
/** A notes page is upright: 7.5 by 10 in. */
const NOTES = { cx: 6_858_000, cy: 9_144_000 };
/** Where PowerPoint puts a title it calls hidden: above the slide, outside its edge. */
const TITLE_HEIGHT = 685_800;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const NAMESPACES = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const PART_TYPE = "application/vnd.openxmlformats-officedocument.presentationml";

export const PPTX_TYPE = `${PART_TYPE}.presentation`;

/** Everything outside XML 1.0's `Char`: control characters, lone surrogates, U+FFFE and U+FFFF. */
const FORBIDDEN = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** `text` as XML character data or an attribute's value. One forbidden character would make the whole file unreadable. */
function xmlText(text: string): string {
  return text.replace(FORBIDDEN, "").replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** One `<a:p>` per line; PowerPoint wants at least one in every text body. */
function lines(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => (line === "" ? "<a:p/>" : `<a:p><a:r><a:t>${xmlText(line)}</a:t></a:r></a:p>`))
    .join("");
}

const box = (x: number, y: number, cx: number, cy: number) =>
  `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;

const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

/** A placeholder: `ph` is its type, `shape` its `<p:spPr>` children and `body` its text, when it has one. */
const placeholder = (id: number, name: string, ph: string, shape: string, body?: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${ph.includes("sldImg") ? ' noRot="1" noChangeAspect="1"' : ""}/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${shape}</p:spPr>${body === undefined ? "" : `<p:txBody>${body}</p:txBody>`}</p:sp>`;

const slideData = (shapes: string, background = "") =>
  `<p:cSld>${background}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;

const BACKGROUND = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';
const COLOR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const INHERIT_COLORS = "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>";

/** A title or notes style: one level, in the theme's text colour. */
const level = (size: number, font: "+mj-lt" | "+mn-lt") =>
  `<a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:lvl1pPr>`;

/** The layout's title stays on the slide: it is what a slide added later in PowerPoint starts from. */
const TITLE_BOX = box(838_200, 365_125, 10_515_600, 1_325_563);

const MASTER = `<p:sldMaster ${NAMESPACES}>${slideData(
  placeholder(
    2,
    "Title",
    'type="title"',
    TITLE_BOX + RECT,
    '<a:bodyPr anchor="ctr"/><a:lstStyle/><a:p/>',
  ),
  BACKGROUND,
)}${COLOR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(4400, "+mj-lt")}</p:titleStyle><p:bodyStyle>${level(2800, "+mn-lt")}</p:bodyStyle><p:otherStyle>${level(1800, "+mn-lt")}</p:otherStyle></p:txStyles></p:sldMaster>`;

const LAYOUT = `<p:sldLayout ${NAMESPACES} type="titleOnly" preserve="1">${slideData(
  placeholder(2, "Title", 'type="title"', "", "<a:bodyPr/><a:lstStyle/><a:p/>"),
).replace("<p:cSld>", '<p:cSld name="Title Only">')}${INHERIT_COLORS}</p:sldLayout>`;

const NOTES_IMAGE = box(685_800, 1_143_000, 5_486_400, 3_086_100);
const NOTES_BODY = box(685_800, 4_400_550, 5_486_400, 3_600_450);

const NOTES_MASTER = `<p:notesMaster ${NAMESPACES}>${slideData(
  placeholder(2, "Slide Image", 'type="sldImg" idx="2"', NOTES_IMAGE + RECT) +
    placeholder(
      3,
      "Notes",
      'type="body" sz="quarter" idx="3"',
      NOTES_BODY + RECT,
      "<a:bodyPr/><a:lstStyle/><a:p/>",
    ),
  BACKGROUND,
)}${COLOR_MAP}<p:notesStyle>${level(1200, "+mn-lt")}</p:notesStyle></p:notesMaster>`;

const color = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;
const font = (name: string) =>
  `<a:${name}><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
const PLAIN_FILL = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const PLAIN_LINE = `<a:ln w="9525">${PLAIN_FILL}</a:ln>`;
const NO_EFFECT = "<a:effectStyle><a:effectLst/></a:effectStyle>";

/** Plain black on white: every slide is a picture, so the theme shows only in what is added later. */
const THEME = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="docwalk"><a:themeElements><a:clrScheme name="docwalk">${[
  color("dk1", "000000"),
  color("lt1", "FFFFFF"),
  color("dk2", "44546A"),
  color("lt2", "E7E6E6"),
  color("accent1", "4472C4"),
  color("accent2", "ED7D31"),
  color("accent3", "A5A5A5"),
  color("accent4", "FFC000"),
  color("accent5", "5B9BD5"),
  color("accent6", "70AD47"),
  color("hlink", "0563C1"),
  color("folHlink", "954F72"),
].join(
  "",
)}</a:clrScheme><a:fontScheme name="docwalk">${font("majorFont")}${font("minorFont")}</a:fontScheme><a:fmtScheme name="docwalk"><a:fillStyleLst>${PLAIN_FILL.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${PLAIN_LINE.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${NO_EFFECT.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${PLAIN_FILL.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/** The title off the slide's top edge, then the picture over the whole slide. */
const slideXml = ({ title }: PptxSlide) =>
  `<p:sld ${NAMESPACES}>${slideData(
    placeholder(
      2,
      "Title",
      'type="title"',
      box(0, -TITLE_HEIGHT, SLIDE.cx, TITLE_HEIGHT),
      // Anchored at the bottom, a long title grows away from the slide.
      `<a:bodyPr anchor="b"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr sz="1800"/><a:t>${xmlText(title)}</a:t></a:r></a:p>`,
    ) +
      `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Slide picture" descr="${xmlText(title)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(0, 0, SLIDE.cx, SLIDE.cy)}${RECT}</p:spPr></p:pic>`,
  )}${INHERIT_COLORS}</p:sld>`;

/** One paragraph per line, and an empty one between two comments. */
const notesXml = ({ notes }: PptxSlide) =>
  `<p:notes ${NAMESPACES}>${slideData(
    placeholder(2, "Slide Image", 'type="sldImg"', "") +
      placeholder(
        3,
        "Notes",
        'type="body" idx="1"',
        "",
        `<a:bodyPr/><a:lstStyle/>${lines(notes.join("\n\n"))}`,
      ),
  )}${INHERIT_COLORS}</p:notes>`;

/** A `.rels` part: `rId1`, `rId2`, … in the order given. Targets are this module's own, inside the package. */
const relationships = (...targets: [type: string, target: string][]) =>
  `<Relationships xmlns="${PACKAGE}/relationships">${targets
    .map(([type, target], i) => {
      const uri = type === "core-properties" ? `${PACKAGE}/relationships/metadata` : OFFICE;
      return `<Relationship Id="rId${i + 1}" Type="${uri}/${type}" Target="${target}"/>`;
    })
    .join("")}</Relationships>`;

/** Where the picture of the slide at `index` (0-based) goes. */
export const picturePath = (index: number) => `ppt/media/slide${index + 1}.png`;

/** Every XML part of a presentation with these slides, by its path in the package, the content types first. */
export function pptxParts(title: string, slides: readonly PptxSlide[]): Map<string, string> {
  const parts = new Map<string, string>();
  const types: string[] = [];
  const add = (path: string, type: string, xml: string) => {
    parts.set(path, xml);
    types.push(`<Override PartName="/${path}" ContentType="${type}"/>`);
  };
  // First in the zip, where readers that sniff the file look for it; filled in at the end.
  parts.set("[Content_Types].xml", "");
  parts.set(
    "_rels/.rels",
    relationships(
      ["officeDocument", "ppt/presentation.xml"],
      ["core-properties", "docProps/core.xml"],
    ),
  );
  // The title and nothing else: no author, no dates, no application.
  add(
    "docProps/core.xml",
    "application/vnd.openxmlformats-package.core-properties+xml",
    `<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(title)}</dc:title></cp:coreProperties>`,
  );
  const FIRST_SLIDE = 4; // after the presentation's three other relationships
  add(
    "ppt/presentation.xml",
    `${PPTX_TYPE}.main+xml`,
    `<p:presentation ${NAMESPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${FIRST_SLIDE + i}"/>`)
      .join(
        "",
      )}</p:sldIdLst><p:sldSz cx="${SLIDE.cx}" cy="${SLIDE.cy}"/><p:notesSz cx="${NOTES.cx}" cy="${NOTES.cy}"/></p:presentation>`,
  );
  parts.set(
    "ppt/_rels/presentation.xml.rels",
    relationships(
      ["slideMaster", "slideMasters/slideMaster1.xml"],
      ["notesMaster", "notesMasters/notesMaster1.xml"],
      ["theme", "theme/theme1.xml"],
      ...slides.map((_, i): [string, string] => ["slide", `slides/slide${i + 1}.xml`]),
    ),
  );
  const themeType = "application/vnd.openxmlformats-officedocument.theme+xml";
  add("ppt/theme/theme1.xml", themeType, THEME);
  add("ppt/theme/theme2.xml", themeType, THEME);
  add("ppt/slideMasters/slideMaster1.xml", `${PART_TYPE}.slideMaster+xml`, MASTER);
  parts.set(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relationships(
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["theme", "../theme/theme1.xml"],
    ),
  );
  add("ppt/slideLayouts/slideLayout1.xml", `${PART_TYPE}.slideLayout+xml`, LAYOUT);
  parts.set(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    relationships(["slideMaster", "../slideMasters/slideMaster1.xml"]),
  );
  add("ppt/notesMasters/notesMaster1.xml", `${PART_TYPE}.notesMaster+xml`, NOTES_MASTER);
  parts.set(
    "ppt/notesMasters/_rels/notesMaster1.xml.rels",
    relationships(["theme", "../theme/theme2.xml"]),
  );
  slides.forEach((slide, i) => {
    const file = `slide${i + 1}.xml`;
    const hasNotes = slide.notes.length > 0;
    add(`ppt/slides/${file}`, `${PART_TYPE}.slide+xml`, slideXml(slide));
    parts.set(
      `ppt/slides/_rels/${file}.rels`,
      relationships(
        ["slideLayout", "../slideLayouts/slideLayout1.xml"],
        ["image", `../media/slide${i + 1}.png`],
        ...(hasNotes ? [["notesSlide", `../notesSlides/${file}`] as [string, string]] : []),
      ),
    );
    if (!hasNotes) return;
    add(`ppt/notesSlides/${file}`, `${PART_TYPE}.notesSlide+xml`, notesXml(slide));
    parts.set(
      `ppt/notesSlides/_rels/${file}.rels`,
      relationships(
        ["notesMaster", "../notesMasters/notesMaster1.xml"],
        ["slide", `../slides/${file}`],
      ),
    );
  });
  parts.set(
    "[Content_Types].xml",
    `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${types.join("")}</Types>`,
  );
  for (const [path, xml] of parts) parts.set(path, XML + xml);
  return parts;
}
