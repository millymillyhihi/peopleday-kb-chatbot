#!/usr/bin/env python3
"""
render_slides.py - PeopleDay Assistant slide renderer

Renders every slide of the PeopleDay Quick Card decks to PNG so the web app can
open the exact source slide offline.

Drawing is done with AppKit/Quartz at the slide's true 16:9 geometry. The
rendering is intentionally conservative: it reproduces pictures, shape fills,
and text runs faithfully enough for reference viewing.
"""

import json
import os
import re

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, MSO_AUTO_SHAPE_TYPE
from pptx.util import Emu

import Quartz
import AppKit

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
OUT_DIR = os.path.join(PROJECT, "slides")

DECKS = [
    ("Quick Cards-Recruiting-2026_NDE.pptx", "recruit"),
    ("QuickCards_Offer_20261120.pptx", "offer"),
    ("QuickCards_Onboard_20261120.pptx", "onboard"),
]

DECK_SEARCH_PATHS = [
    os.path.expanduser("~/Downloads"),
    os.path.expanduser("~/Desktop"),
]

SLIDE_SCALE = 2.0  # 2 px per slide point => 1920x1080 for a 16:9 deck


def _scale():
    return SLIDE_SCALE


# --------------------------------------------------------------------------- helpers


def find_deck(filename):
    for folder in DECK_SEARCH_PATHS:
        candidate = os.path.join(folder, filename)
        if os.path.exists(candidate):
            return candidate
    return None


def emu_to_pt(value):
    return float(value or 0) / 12700.0


def rgb_from_color_format(color):
    try:
        rgb = color.rgb
        if rgb is None:
            return None
        return (rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0, 1.0)
    except Exception:
        return None


def theme_fallback_color(shape):
    try:
        theme = shape.fill.fore_color.theme_color
        if theme is not None:
            return THEME_COLORS.get(str(theme).split(".")[0], None)
    except Exception:
        pass
    return None


THEME_COLORS = {
    "BACKGROUND_1": (1.0, 1.0, 1.0, 1.0),
    "TEXT_1": (0.09, 0.11, 0.15, 1.0),
    "ACCENT_1": (0.16, 0.33, 0.75, 1.0),
    "ACCENT_2": (0.0, 0.6, 0.78, 1.0),
    "ACCENT_3": (0.35, 0.4, 0.45, 1.0),
    "ACCENT_4": (0.95, 0.6, 0.1, 1.0),
    "ACCENT_5": (0.0, 0.65, 0.35, 1.0),
    "ACCENT_6": (0.75, 0.2, 0.35, 1.0),
}


def ns_color(rgba):
    return AppKit.NSColor.colorWithCalibratedRed_green_blue_alpha_(*rgba)


def rects_intersect_area(a, b):
    ax1, ay1 = a.origin.x, a.origin.y
    ax2, ay2 = ax1 + a.size.width, ay1 + a.size.height
    bx1, by1 = b.origin.x, b.origin.y
    bx2, by2 = bx1 + b.size.width, by1 + b.size.height
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    return (ix2 - ix1) * (iy2 - iy1)


def rect_union_area(a, b):
    ax1, ay1 = a.origin.x, a.origin.y
    ax2, ay2 = ax1 + a.size.width, ay1 + a.size.height
    bx1, by1 = b.origin.x, b.origin.y
    bx2, by2 = bx1 + b.size.width, by1 + b.size.height
    ux1, uy1 = min(ax1, bx1), min(ay1, by1)
    ux2, uy2 = max(ax2, bx2), max(ay2, by2)
    return (ux2 - ux1) * (uy2 - uy1)


def rect_iou(a, b):
    inter = rects_intersect_area(a, b)
    if inter <= 0:
        return 0.0
    union = a.size.width * a.size.height + b.size.width * b.size.height - inter
    return inter / union if union > 0 else 0.0


def rect_from_shape(shape, slide_h):
    left = emu_to_pt(shape.left)
    top = emu_to_pt(shape.top)
    width = emu_to_pt(shape.width)
    height = emu_to_pt(shape.height)
    return Quartz.CGRectMake(left, slide_h - top - height, width, height)


def shape_fill_color(shape):
    try:
        fill = shape.fill
        if fill.type is None:
            return None
        return rgb_from_color_format(fill.fore_color) or theme_fallback_color(shape)
    except Exception:
        return None


def shape_line_color(shape):
    try:
        if shape.line.fill.type is None:
            return None
        return rgb_from_color_format(shape.line.fill.fore_color)
    except Exception:
        return None


def run_font(run, base_size, base_name):
    size = base_size
    name = base_name
    bold = False
    try:
        if run.font.size:
            size = run.font.size.pt
        if run.font.bold is not None:
            bold = run.font.bold
        if run.font.name:
            name = run.font.name
    except Exception:
        pass

    # Replace uncommon fonts with a system equivalent.
    if name and "Segoe" in name:
        name = "Helvetica"
    elif name not in ("Arial", "Calibri", "Helvetica", "Verdana", "Tahoma"):
        name = "Helvetica"

    ns_font = AppKit.NSFont.fontWithName_size_(name, size)
    if ns_font is None:
        ns_font = AppKit.NSFont.systemFontOfSize_(size)
    if bold:
        bold_font = AppKit.NSFontManager.sharedFontManager().convertFont_toHaveTrait_(
            ns_font, AppKit.NSBoldFontMask
        )
        if bold_font:
            ns_font = bold_font
    return ns_font, size


def draw_picture(shape, slide_h):
    try:
        data = shape.image.blob
    except Exception:
        return

    ns_data = AppKit.NSData.dataWithBytes_length_(data, len(data))
    ns_image = AppKit.NSImage.alloc().initWithData_(ns_data)
    if ns_image is None:
        return

    rect = rect_from_shape(shape, slide_h)
    ns_image.drawInRect_fromRect_operation_fraction_(
        rect,
        Quartz.CGRectMake(0, 0, ns_image.size().width, ns_image.size().height),
        AppKit.NSCompositingOperationSourceOver,
        1.0,
    )


def _paragraph_alignment(paragraph):
    try:
        if paragraph.alignment is not None:
            align_name = str(paragraph.alignment)
            if "CENTER" in align_name:
                return AppKit.NSCenterTextAlignment
            if "RIGHT" in align_name:
                return AppKit.NSRightTextAlignment
    except Exception:
        pass
    return AppKit.NSLeftTextAlignment


def _build_paragraph_attrs(paragraph, base_size, base_name, base_color):
    """Return an attributed string for one paragraph, honouring per-run fonts/colours."""
    attr_string = AppKit.NSMutableAttributedString.alloc().init()
    for run in paragraph.runs:
        text = run.text.replace("\t", " ").replace("\r", "\n").replace("\x0b", "\n")
        if not text:
            continue
        ns_font, _ = run_font(run, base_size, base_name)
        run_color = base_color
        try:
            rgb = rgb_from_color_format(run.font.color)
            if rgb:
                run_color = rgb
        except Exception:
            pass
        attrs = {
            AppKit.NSFontAttributeName: ns_font,
            AppKit.NSForegroundColorAttributeName: ns_color(run_color),
        }
        bit = AppKit.NSAttributedString.alloc().initWithString_attributes_(text, attrs)
        attr_string.appendAttributedString_(bit)
    return attr_string


def draw_text(shape, slide_h, drawn_text_rects=None):
    if not getattr(shape, "has_text_frame", False) or not shape.has_text_frame:
        return
    text_frame = shape.text_frame
    raw_text = text_frame.text.strip()
    if not raw_text:
        return

    box = rect_from_shape(shape, slide_h)

    # Skip duplicate text frames (same text + strongly overlapping bounds).
    if drawn_text_rects is not None:
        for prev_text, prev_rect in drawn_text_rects:
            if prev_text == raw_text and rect_iou(box, prev_rect) > 0.65:
                return
        drawn_text_rects.append((raw_text, box))

    width = max(1.0, box.size.width)
    left = box.origin.x

    margin_left = emu_to_pt(text_frame.margin_left or 0)
    margin_right = emu_to_pt(text_frame.margin_right or 0)
    margin_top = emu_to_pt(text_frame.margin_top or 0)
    margin_bottom = emu_to_pt(text_frame.margin_bottom or 0)

    usable_width = max(1.0, width - margin_left - margin_right)
    usable_height = max(1.0, box.size.height - margin_top - margin_bottom)

    y_cursor = box.origin.y + box.size.height - margin_bottom

    for paragraph in text_frame.paragraphs:
        runs = [run for run in paragraph.runs if run.text]
        if not runs:
            y_cursor -= emu_to_pt(paragraph.space_before or 0) + emu_to_pt(paragraph.space_after or 0)
            continue

        first = runs[0]
        base_size = 12.0
        base_name = "Helvetica"
        base_color = (0.12, 0.15, 0.2, 1.0)
        try:
            if first.font.size:
                base_size = first.font.size.pt
            rgb = rgb_from_color_format(first.font.color)
            if rgb:
                base_color = rgb
        except Exception:
            pass

        alignment = _paragraph_alignment(paragraph)
        paragraph_style = AppKit.NSMutableParagraphStyle.alloc().init()
        paragraph_style.setAlignment_(alignment)
        paragraph_style.setLineBreakMode_(AppKit.NSLineBreakByWordWrapping)

        attr_string = _build_paragraph_attrs(paragraph, base_size, base_name, base_color)
        if attr_string.length() == 0:
            continue

        # Apply paragraph style to the whole attributed string.
        full_range = AppKit.NSMakeRange(0, attr_string.length())
        attr_string.addAttribute_value_range_(AppKit.NSParagraphStyleAttributeName, paragraph_style, full_range)

        # Measure the wrapped paragraph.
        max_size = AppKit.NSMakeSize(usable_width, 1e6)
        opts = AppKit.NSStringDrawingUsesLineFragmentOrigin
        ctx = None
        measured = attr_string.boundingRectWithSize_options_context_(max_size, opts, ctx)
        block_height = min(measured.size.height, usable_height)
        if block_height <= 0:
            continue

        # Make sure we stay inside the text box.
        if y_cursor - block_height < box.origin.y + margin_top:
            block_height = max(1.0, y_cursor - (box.origin.y + margin_top))
            if block_height <= 1.0:
                break

        draw_rect = Quartz.CGRectMake(
            left + margin_left,
            y_cursor - block_height,
            usable_width,
            block_height,
        )
        attr_string.drawInRect_(draw_rect)

        y_cursor -= block_height + emu_to_pt(paragraph.space_after or 0)


def draw_autoshape(shape, slide_h, drawn_text_rects=None):
    rect = rect_from_shape(shape, slide_h)
    fill = shape_fill_color(shape)
    is_oval = False
    try:
        is_oval = shape.auto_shape_type == MSO_AUTO_SHAPE_TYPE.OVAL
    except Exception:
        pass

    if fill:
        ns_color(fill).setFill()
        if is_oval:
            AppKit.NSBezierPath.bezierPathWithOvalInRect_(rect).fill()
        else:
            rx = min(6.0, rect.size.height / 2.0)
            AppKit.NSBezierPath.bezierPathWithRoundedRect_xRadius_yRadius_(rect, rx, rx).fill()

    stroke = shape_line_color(shape)
    if stroke:
        ns_color(stroke).setStroke()
        AppKit.NSBezierPath.setDefaultLineWidth_(max(1.0, emu_to_pt(shape.line.width or 12700)))
        if is_oval:
            AppKit.NSBezierPath.bezierPathWithOvalInRect_(rect).stroke()
        else:
            rx = min(6.0, rect.size.height / 2.0)
            AppKit.NSBezierPath.bezierPathWithRoundedRect_xRadius_yRadius_(rect, rx, rx).stroke()

    draw_text(shape, slide_h, drawn_text_rects)


def draw_table(shape, slide_h):
    table = shape.table
    box = rect_from_shape(shape, slide_h)
    y = box.origin.y + box.size.height
    for row in table.rows:
        row_h = emu_to_pt(row.height)
        y -= row_h
        x = box.origin.x
        for cell in row.cells:
            idx = list(row.cells).index(cell)
            col_w = emu_to_pt(table.columns[idx].width)
            cell_rect = Quartz.CGRectMake(x, y, col_w, row_h)
            fill = None
            try:
                fill = rgb_from_color_format(cell.fill.fore_color)
            except Exception:
                fill = None
            ns_color(fill or (1, 1, 1, 1)).setFill()
            AppKit.NSBezierPath.bezierPathWithRect_(cell_rect).fill()
            ns_color((0.85, 0.88, 0.92, 1)).setStroke()
            AppKit.NSBezierPath.setDefaultLineWidth_(0.75)
            AppKit.NSBezierPath.bezierPathWithRect_(cell_rect).stroke()
            x += col_w


def draw_group(group, slide_h, drawn_text_rects=None):
    for shape in group.shapes:
        draw_shape(shape, slide_h, drawn_text_rects)


def draw_shape(shape, slide_h, drawn_text_rects=None):
    st = shape.shape_type
    if st == MSO_SHAPE_TYPE.GROUP:
        draw_group(shape, slide_h, drawn_text_rects)
    elif st == MSO_SHAPE_TYPE.PICTURE:
        draw_picture(shape, slide_h)
    elif getattr(shape, "has_table", False) and shape.has_table:
        draw_table(shape, slide_h)
    else:
        draw_autoshape(shape, slide_h, drawn_text_rects)


def render_slide(slide, slide_w, slide_h, out_path):
    scale = _scale()
    image_size = AppKit.NSMakeSize(slide_w * scale, slide_h * scale)
    image = AppKit.NSImage.alloc().initWithSize_(image_size)

    image.lockFocus()
    ctx = AppKit.NSGraphicsContext.currentContext().CGContext()

    # White background.
    AppKit.NSColor.whiteColor().setFill()
    AppKit.NSBezierPath.bezierPathWithRect_(
        Quartz.CGRectMake(0, 0, image_size.width, image_size.height)
    ).fill()

    # Scale into slide points; keep y-up origin (bottom-left).
    Quartz.CGContextScaleCTM(ctx, scale, scale)

    drawn_text_rects = []
    for shape in slide.shapes:
        try:
            draw_shape(shape, slide_h, drawn_text_rects)
        except Exception as exc:
            print(f"    ! shape skipped ({shape.name}): {exc}")

    image.unlockFocus()

    rep = AppKit.NSBitmapImageRep.alloc().initWithData_(image.TIFFRepresentation())
    png_data = rep.representationUsingType_properties_(AppKit.NSPNGFileType, None)
    with open(out_path, "wb") as handle:
        handle.write(png_data)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = {}

    for filename, slug in DECKS:
        path = find_deck(filename)
        if not path:
            print(f"!! deck not found: {filename}")
            continue

        print(f"Rendering {filename}")
        presentation = Presentation(path)
        slide_w = emu_to_pt(presentation.slide_width)
        slide_h = emu_to_pt(presentation.slide_height)
        entries = []

        for index, slide in enumerate(presentation.slides, start=1):
            name = f"{slug}-{index:02d}.png"
            out_path = os.path.join(OUT_DIR, name)
            render_slide(slide, slide_w, slide_h, out_path)

            title = ""
            for shape in slide.shapes:
                if getattr(shape, "has_text_frame", False) and shape.text_frame.text.strip():
                    title = shape.text_frame.text.strip().split("\n")[0]
                    break

            entries.append({"slide": index, "file": name, "title": title})
            print(f"  slide {index:02d} -> {name}")

        manifest[filename] = {
            "slug": slug,
            "label": {
                "recruit": "Recruiting Quick Cards 2026",
                "offer": "Offer Quick Cards (Nov 2026)",
                "onboard": "Onboarding Quick Cards (Nov 2026)",
            }[slug],
            "slideCount": len(entries),
            "slides": entries,
        }

    manifest_path = os.path.join(OUT_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(f"\nManifest -> {manifest_path}")


if __name__ == "__main__":
    main()
