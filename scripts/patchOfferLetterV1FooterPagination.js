#!/usr/bin/env node
/**
 * Footer-only: replace tab-based pagination with a fixed-width two-column table
 * so "Page X of Y" never wraps independently of the registered office address.
 */
const fs = require("fs");
const path = require("path");
const PizZip = require("pizzip");

const TEMPLATE_PATH = path.join(
  __dirname,
  "..",
  "assets",
  "templates",
  "offer-letter-v1.docx"
);

const GREY_TEXT = "5A6472";

const FOOTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14 w15">
  <w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="D0D7E2"/></w:pBdr><w:spacing w:before="120" w:after="80"/></w:pPr></w:p>
  <w:tbl>
    <w:tblPr>
      <w:tblW w:w="5000" w:type="pct"/>
      <w:tblLayout w:type="fixed"/>
      <w:tblBorders>
        <w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/>
        <w:insideH w:val="nil"/><w:insideV w:val="nil"/>
      </w:tblBorders>
      <w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>
    </w:tblPr>
    <w:tblGrid>
      <w:gridCol w:w="7140"/>
      <w:gridCol w:w="2220"/>
    </w:tblGrid>
    <w:tr>
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="7140" w:type="dxa"/>
          <w:vAlign w:val="center"/>
        </w:tcPr>
        <w:p>
          <w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
          <w:r>
            <w:rPr>
              <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
              <w:color w:val="${GREY_TEXT}"/>
              <w:sz w:val="16"/>
            </w:rPr>
            <w:t xml:space="preserve">Registered Office: {{ORGANIZATION.RegisteredOfficeAddress}}</w:t>
          </w:r>
        </w:p>
      </w:tc>
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="2220" w:type="dxa"/>
          <w:vAlign w:val="center"/>
          <w:noWrap/>
        </w:tcPr>
        <w:p>
          <w:pPr>
            <w:jc w:val="right"/>
            <w:spacing w:after="0"/>
            <w:keepLines/>
          </w:pPr>
          <w:r>
            <w:rPr>
              <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
              <w:color w:val="${GREY_TEXT}"/>
              <w:sz w:val="16"/>
            </w:rPr>
            <w:t xml:space="preserve">Page </w:t>
          </w:r>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r>
          <w:r>
            <w:rPr>
              <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
              <w:color w:val="${GREY_TEXT}"/>
              <w:sz w:val="16"/>
            </w:rPr>
            <w:t>1</w:t>
          </w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
          <w:r>
            <w:rPr>
              <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
              <w:color w:val="${GREY_TEXT}"/>
              <w:sz w:val="16"/>
            </w:rPr>
            <w:t xml:space="preserve"> of </w:t>
          </w:r>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r>
          <w:r>
            <w:rPr>
              <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
              <w:color w:val="${GREY_TEXT}"/>
              <w:sz w:val="16"/>
            </w:rPr>
            <w:t>1</w:t>
          </w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>
      </w:tc>
    </w:tr>
  </w:tbl>
</w:ftr>`;

const buffer = fs.readFileSync(TEMPLATE_PATH);
const zip = new PizZip(buffer);
zip.file("word/footer1.xml", FOOTER_XML);
fs.writeFileSync(
  TEMPLATE_PATH,
  zip.generate({ type: "nodebuffer", compression: "DEFLATE" })
);

console.log("Patched offer-letter-v1.docx footer: fixed-width table pagination layout.");