const PizZip = require("pizzip");

const NAVY = "1F3B63";
const HIGHLIGHT = "E8F4FC";

const DOCX_PART_PATTERN =
  /^word\/(document\.xml|header\d+\.xml|footer\d+\.xml)$/i;

function getCellTexts(rowXml) {
  return [...rowXml.matchAll(/<w:tc[\s\S]*?<\/w:tc>/g)].map((match) =>
    [...match[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
      .map((part) => part[1])
      .join("")
      .trim()
  );
}

function shadeRow(rowXml, fill, textColor) {
  let updated = rowXml.replace(
    /<w:tcPr>/g,
    `<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`
  );

  if (!updated.includes("<w:tcPr>")) {
    updated = updated.replace(
      /<w:tc>/g,
      `<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/></w:tcPr>`
    );
  }

  if (textColor) {
    updated = updated.replace(
      /(<w:r><w:rPr>)([\s\S]*?)(<\/w:rPr><w:t)/g,
      `$1<w:color w:val="${textColor}"/><w:b/>$2$3`
    );
  }

  return updated;
}

function styleAnnexureTable(xml) {
  const marker = xml.indexOf("ANNEXURE");

  if (marker < 0) {
    return xml;
  }

  const tableStart = xml.indexOf("<w:tbl>", marker);

  if (tableStart < 0) {
    return xml;
  }

  const tableEnd = xml.indexOf("</w:tbl>", tableStart) + 8;
  const before = xml.slice(0, tableStart);
  const tableXml = xml.slice(tableStart, tableEnd);
  const after = xml.slice(tableEnd);

  const styledTable = tableXml.replace(/<w:tr[\s\S]*?<\/w:tr>/g, (rowXml) => {
    const cells = getCellTexts(rowXml);
    const label = (cells[0] || "").toLowerCase();

    if (label === "components") {
      return shadeRow(rowXml, NAVY, "FFFFFF");
    }

    if (label.includes("gross salary") || label === "total ctc") {
      return shadeRow(rowXml, HIGHLIGHT, null);
    }

    return rowXml;
  });

  return before + styledTable + after;
}

function finalizeOfferLetterPresentation(docxBuffer) {
  const zip = new PizZip(docxBuffer);

  Object.keys(zip.files).forEach((partName) => {
    if (partName !== "word/document.xml") {
      return;
    }

    const updated = styleAnnexureTable(zip.file(partName).asText());
    zip.file(partName, updated);
  });

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

module.exports = {
  finalizeOfferLetterPresentation
};