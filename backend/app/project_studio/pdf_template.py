"""HTML template for the branded PDF Project Studio generates.

Ported verbatim from server.cjs's buildPdfHtml(). The HTML has CSS with literal
curly braces, so we use string.Template ($var syntax) — that way we don't need
to escape every `{` and `}` in CSS. Conditional content (logo, tagline, etc.)
is precomputed in Python and passed in as already-rendered strings.
"""

from __future__ import annotations

from html import escape
from string import Template
from typing import Any

from bs4 import BeautifulSoup

# CSS is in the same Template so the colors can be injected, but the CSS curly
# braces are safe because string.Template only looks for $-prefixed identifiers.
_PDF_HTML = Template(r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<style>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html { font-size: 10pt; }
body {
  font-family: 'Segoe UI', Arial, sans-serif;
  color: #1a1a1a;
  background: #fff;
  width: 210mm;
}

/* Cover page fills the whole sheet (no margins). Subsequent content pages
   get a comfortable 16mm top / 14mm bottom margin so headings don't sit
   flush against the page edge and the last line of body text doesn't fall
   off the bottom. Named @page rules let us apply each independently. */
@page         { size: A4; margin: 0; }
@page coverPage   { size: A4; margin: 0; }
@page contentPage { size: A4; margin: 16mm 0 14mm 0; }

.cover {
  page: coverPage;
  width: 210mm; height: 297mm;
  display: flex; flex-direction: column;
  page-break-after: always;
  overflow: hidden; background: #fff;
}

.cov-top {
  background: $primary;
  padding: 28px 44px;
  display: flex; align-items: center; gap: 18px;
  flex-shrink: 0;
}
.cov-logo-wrap {
  background: #ffffff; border-radius: 8px; padding: 7px 13px;
  display: inline-flex; align-items: center; justify-content: center;
  flex-shrink: 0; line-height: 0;
}
.cov-logo { height: 42px; max-width: 150px; object-fit: contain; display: block; }
.cov-logo-init {
  width: 50px; height: 50px; border-radius: 50%;
  background: rgba(255,255,255,0.2);
  display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: 22px; font-weight: 900; flex-shrink: 0;
}
.cov-company { display: flex; flex-direction: column; }
.cov-co-name { font-size: 19px; font-weight: 800; color: #fff; }
.cov-tagline { font-size: 9px; color: rgba(255,255,255,0.7); margin-top: 2px; }

.cov-body {
  flex: 1; padding: 44px 44px 32px;
  display: flex; flex-direction: column; justify-content: center; gap: 0;
}
.cov-badge {
  font-size: 8pt; font-weight: 700; color: $secondary;
  text-transform: uppercase; letter-spacing: .13em; margin-bottom: 10px;
}
.cov-title {
  font-size: 24pt; font-weight: 900; color: #0a0a0a;
  line-height: 1.12; letter-spacing: -.3px;
  border-left: 5px solid $primary; padding-left: 14px; margin-bottom: 5px;
}
.cov-project-name { font-size: 11.5px; color: #666; padding-left: 19px; margin-bottom: 28px; }

.cov-info { width: 100%; border-collapse: collapse; font-size: 9pt; border: 1px solid #dde0e6; }
.cov-info td {
  padding: 7px 14px; border-bottom: 1px solid #eaedf2;
  vertical-align: middle; line-height: 1.4;
}
.cov-info tr:last-child td { border-bottom: none; }
.cov-info td:first-child {
  font-weight: 700; color: #555; background: #f6f7fa;
  width: 140px; white-space: nowrap;
}

.cov-foot {
  background: $secondary; padding: 14px 44px;
  display: flex; justify-content: space-between; align-items: center;
  flex-shrink: 0;
}
.cov-foot-addr { color: rgba(255,255,255,.85); font-size: 7.5pt; }
.cov-foot-conf { color: rgba(255,255,255,.6); font-size: 7pt; font-style: italic; }

/* Bind the content section to the `contentPage` rule so its top + bottom
   margins are applied on every page break inside it. Horizontal padding
   stays here (left/right margin is intentionally 0 on @page so this
   single source of truth controls inset width). */
.content-wrap { page: contentPage; width: 210mm; padding: 0 20mm; }

.doc-header {
  display: flex; justify-content: space-between; align-items: center;
  /* No top padding — the @page margin already provides 16mm above us. */
  padding: 0 0 6px;
  border-bottom: 1.5px solid $primary; margin-bottom: 14px;
  font-size: 7.5pt; color: #888;
}
.doc-header-left { font-weight: 700; color: $primary; }
.doc-header-right { text-align: right; }

/* @page contentPage already provides 14mm of bottom margin per page. */
.content-body { padding-bottom: 0; }

h1 {
  font-size: 15pt; font-weight: 800; color: #0a0a0a;
  margin: 0 0 11px; padding-bottom: 6px;
  border-bottom: 2.5px solid $primary; page-break-after: avoid;
}
h2 {
  font-size: 12pt; font-weight: 700; color: #111;
  margin: 18px 0 8px; padding-bottom: 4px;
  border-bottom: 1px solid #e0e0e0; page-break-after: avoid;
}
h3 { font-size: 10.5pt; font-weight: 700; color: $secondary; margin: 14px 0 5px; page-break-after: avoid; }
h4 { font-size: 10pt; font-weight: 600; color: #333; margin: 12px 0 4px; page-break-after: avoid; }

/* === Pagination ============================================================
   Every top-level section starts on a fresh page, and every subsection is
   kept together so a heading + its table or prose never gets split.
   The `.section-heading` and `.subsection` classes are added at build time
   by _restructure_content() — see the helper below this template. */
h2.section-heading {
  page-break-before: always;
  break-before: page;
}
.subsection {
  page-break-inside: avoid;
  break-inside: avoid;
  margin: 8px 0 14px;
}
.subsection h3 { page-break-after: avoid; }
.subsection h4 { page-break-after: avoid; }
p { margin: 0 0 8px; line-height: 1.65; }
ul, ol { margin: 0 0 8px 20px; }
li { margin-bottom: 4px; line-height: 1.6; }
li > p { margin: 0; }
strong { font-weight: 700; }
em { font-style: italic; color: #555; }
a { color: $primary; text-decoration: underline; }

code {
  background: #f4f4f6; border: 1px solid #ddd; border-radius: 3px;
  padding: 1px 4px; font-family: 'Consolas','Courier New',monospace;
  font-size: 8.5pt; color: $secondary;
}
pre {
  background: #f8f8f8; border: 1px solid #e0e0e0; border-radius: 6px;
  padding: 10px 13px; overflow: hidden; margin: 0 0 12px;
  page-break-inside: avoid;
}
pre code { background: none; border: none; padding: 0; color: #333; font-size: 8.5pt; }

blockquote {
  border-left: 4px solid $primary; background: #f9f9fb;
  padding: 8px 14px; margin: 0 0 12px; border-radius: 0 4px 4px 0;
}
blockquote p { margin: 0 0 3px; color: #555; font-size: 9.5pt; }
blockquote p:last-child { margin: 0; }

hr { border: none; border-top: 1px solid #e8e8e8; margin: 14px 0; }

table {
  width: 100%; border-collapse: collapse;
  margin: 0 0 14px; font-size: 9.5pt;
  page-break-inside: avoid;
}
thead { background: ${primary}18; }
th {
  padding: 7px 10px; text-align: left;
  font-size: 8pt; font-weight: 700; color: $primary;
  text-transform: uppercase; letter-spacing: .05em;
  border: 1px solid ${primary}33;
}
td { padding: 6px 10px; border: 1px solid #e4e4e4; vertical-align: top; line-height: 1.5; }
tr:nth-child(even) td { background: #fafafa; }
</style>
</head>
<body>

<div class="cover">
  <div class="cov-top">
    $logo_tag
    <div class="cov-company">
      <div class="cov-co-name">$company_name</div>
      $tagline_html
    </div>
  </div>

  <div class="cov-body">
    <div class="cov-badge">Engineering Document</div>
    <div class="cov-title">$document_title</div>
    <div class="cov-project-name">$project_name</div>

    <table class="cov-info">
      <tr><td>Project</td>       <td>$project_name_or_dash</td></tr>
      <tr><td>Reference No.</td> <td>$reference_tag</td></tr>
      <tr><td>Client</td>        <td>$client_name</td></tr>
      <tr><td>Location</td>      <td>$location</td></tr>
      <tr><td>Revision</td>      <td>$rev</td></tr>
      <tr><td>Date</td>          <td>$date_str</td></tr>
      <tr><td>Prepared by</td>   <td>$prepared_by</td></tr>
    </table>
  </div>

  <div class="cov-foot">
    <span class="cov-foot-addr">$footer_addr</span>
    <span class="cov-foot-conf">Confidential</span>
  </div>
</div>

<div class="content-wrap">
  <div class="doc-header">
    <span class="doc-header-left">$company_name_short</span>
    <span>$document_title</span>
    <span class="doc-header-right">$header_right</span>
  </div>
  <div class="content-body">
    $content_html
  </div>
</div>

</body>
</html>""")


def _safe(value: Any, fallback: str = "—") -> str:
    """HTML-escape a value, returning fallback if empty/None."""
    if value is None or value == "":
        return fallback
    return escape(str(value))


def _restructure_content(html: str) -> str:
    """Rewrite the document body so the page-break CSS rules can find the
    elements they target.

    The Project Studio prompts ask Claude to use:
      • ``## N. Section``  → top-level section (rendered as <h2>)
      • ``### N.M Sub``    → subsection      (rendered as <h3>)

    To force every top-level section onto a new page and to keep each
    subsection on a single page, we:

      1. Add ``class="section-heading"`` to every <h2> — CSS does
         ``page-break-before: always`` on that class.
      2. Wrap every <h3> together with the elements that follow it
         (paragraphs, tables, lists, h4s, …) up to the next <h2>/<h3>
         in a ``<div class="subsection">``. CSS does
         ``page-break-inside: avoid`` on that wrapper, so the engine
         pushes the whole block to the next page rather than splitting
         it across a page boundary.

    Returns the rewritten HTML string. Falls back to the input unchanged
    if BeautifulSoup chokes on it (defensive — we'd rather render an
    ugly PDF than no PDF).
    """
    if not html:
        return html
    try:
        soup = BeautifulSoup(html, "html.parser")
    except Exception:
        return html

    # Snapshot children before mutating — appending into a new tag below
    # would otherwise invalidate the iteration.
    root_children = list(soup.contents)
    new_items: list = []
    cur_sub = None

    for el in root_children:
        is_tag = getattr(el, "name", None) is not None

        if is_tag and el.name == "h2":
            # Close any open subsection before the section heading.
            if cur_sub is not None:
                new_items.append(cur_sub)
                cur_sub = None
            classes = el.get("class") or []
            if "section-heading" not in classes:
                el["class"] = list(classes) + ["section-heading"]
            new_items.append(el)
        elif is_tag and el.name == "h3":
            if cur_sub is not None:
                new_items.append(cur_sub)
            cur_sub = soup.new_tag("div", attrs={"class": "subsection"})
            cur_sub.append(el)
        else:
            # Paragraphs, tables, lists, h4, navigable strings, etc.
            # Belong to the currently-open subsection if one exists.
            if cur_sub is not None:
                cur_sub.append(el)
            else:
                new_items.append(el)

    if cur_sub is not None:
        new_items.append(cur_sub)

    soup.clear()
    for item in new_items:
        soup.append(item)
    return str(soup)


def build_pdf_html(
    *,
    content_html: str,
    document_title: str,
    rev: str,
    date_str: str,
    project: dict[str, Any],
    cp: dict[str, Any],
) -> str:
    """Build the branded PDF HTML. Mirrors server.cjs's buildPdfHtml()."""
    primary = cp.get("primaryColor") or "#1a3a6e"
    secondary = cp.get("secondaryColor") or "#c7410a"
    company_name = cp.get("companyName") or "Company Name"
    company_name_short = cp.get("companyName") or "Rover IQ"

    logo_data_url = cp.get("logoDataUrl")
    if logo_data_url:
        logo_tag = (
            f'<div class="cov-logo-wrap"><img class="cov-logo" '
            f'src="{escape(logo_data_url, quote=True)}" '
            f'alt="{escape(company_name, quote=True)}"/></div>'
        )
    else:
        initial = (company_name or "R")[0].upper()
        logo_tag = f'<div class="cov-logo-init">{escape(initial)}</div>'

    tagline = cp.get("tagline")
    tagline_html = (
        f'<div class="cov-tagline">{escape(tagline)}</div>' if tagline else ""
    )

    project_name = project.get("name") or ""
    reference_tag = project.get("referenceTag") or project.get("name") or ""

    address_parts = [
        p for p in (
            cp.get("addressLine1"), cp.get("addressLine2"),
            cp.get("city"), cp.get("country"),
        ) if p
    ]
    footer_bits = [" · ".join(address_parts)]
    if cp.get("phone"):
        footer_bits.append(cp["phone"])
    if cp.get("email"):
        footer_bits.append(cp["email"])
    footer_addr = " · ".join(b for b in footer_bits if b)

    header_right_parts = []
    if reference_tag:
        header_right_parts.append(reference_tag)
    header_right_parts.append(rev)
    header_right_parts.append(date_str)
    header_right = " · ".join(header_right_parts)

    prepared_by = f"{company_name} — AI-Assisted Document"

    # Apply pagination structure: every <h2> gets a page break before it,
    # and every <h3> + its following content is wrapped in <div.subsection>
    # so the print engine never splits it across pages.
    paginated_content = _restructure_content(content_html)

    # CSS includes literal "$primary18" / "$primary33" for transparent variants,
    # but string.Template treats them as $primary followed by literal "18".
    # safe_substitute() handles this correctly because $primary is defined.
    return _PDF_HTML.safe_substitute(
        primary=primary,
        secondary=secondary,
        logo_tag=logo_tag,
        company_name=escape(company_name),
        company_name_short=escape(company_name_short),
        tagline_html=tagline_html,
        document_title=escape(document_title),
        project_name=escape(project_name),
        project_name_or_dash=_safe(project_name),
        reference_tag=_safe(project.get("referenceTag")),
        client_name=_safe(project.get("clientName")),
        location=_safe(project.get("location")),
        rev=escape(rev),
        date_str=escape(date_str),
        prepared_by=escape(prepared_by),
        footer_addr=escape(footer_addr),
        header_right=escape(header_right),
        content_html=paginated_content,
    )
