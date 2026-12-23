"""CLI subcommand registration for `media-cli image ...`."""
from __future__ import annotations

import argparse
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.output import make_artifact
from media_cli.image.batch import run_batch
from media_cli.image.client import VALID_IMAGE_SIZES, ImageClient, parse_image_list
from media_cli.image.postprocess import (
    make_contact_sheet,
    portrait_polish,
    resize_images,
    superres_image,
)
from media_cli.image.transfer import describe_image, inpaint_image, transfer_image


def _handle_generate(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    client = ImageClient(settings, model_override=args.model)
    imgs = parse_image_list(args.image)
    dest, url = client.generate_to_file(
        args.prompt,
        images=imgs or None,
        size=args.size,
        watermark=args.watermark,
        output_path=args.output,
        category="images/generated",
        prefix="dream",
        ext="jpg",
    )
    return {
        "model": client.endpoint.model,
        "artifacts": [make_artifact("image", dest, url=url)],
        "data": {"prompt": args.prompt, "size": args.size, "reference_count": len(imgs)},
    }


def _handle_edit(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    client = ImageClient(settings, model_override=args.model)
    imgs = parse_image_list(args.image)
    dest, url, used_prompt = client.interactive_edit(
        imgs,
        prompt=args.prompt,
        point=tuple(args.point) if args.point else None,
        bbox=tuple(args.bbox) if args.bbox else None,
        action=args.action,
        width=args.width,
        height=args.height,
        size=args.size,
        output_path=args.output,
    )
    return {
        "model": client.endpoint.model,
        "artifacts": [make_artifact("image", dest, url=url)],
        "data": {"prompt_used": used_prompt, "size": args.size},
    }


def _handle_inpaint(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    refs = parse_image_list(args.ref)
    res = inpaint_image(
        settings,
        image_path=args.image,
        box_spec=args.box,
        prompt=args.prompt or "",
        refs=refs,
        size=args.size,
        output_path=args.output,
    )
    return {
        "model": res["model"],
        "artifacts": [make_artifact("image", res["path"], url=res.get("url"))],
        "data": {"box_px": res["box_px"], "image_size": res["image_size"]},
    }


def _handle_transfer(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    refs = parse_image_list(args.ref)
    res = transfer_image(
        settings,
        target=args.target,
        refs=refs,
        mode=args.mode,
        strength=args.strength,
        prompt=args.prompt or "",
        feedback=args.feedback or "",
        use_describe=args.describe,
        size=args.size,
        output_path=args.output,
    )
    return {
        "model": res["model"],
        "artifacts": [make_artifact("image", res["path"], url=res.get("url"))],
        "data": {
            "mode": res["mode"],
            "strength": res["strength"],
            "prompt_used": res["prompt_used"],
            "descriptions": res["descriptions"],
        },
    }


def _handle_batch(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = run_batch(
        settings,
        refs_dir=args.refs_dir,
        out_dir=args.out_dir,
        styles=args.styles,
        styles_file=args.styles_file,
        preset=args.preset,
        prompt_template=args.prompt_template,
        size=args.size,
        long_edge=args.long_edge,
        workers=args.workers,
        recursive=args.recursive,
        limit_refs=args.limit_refs,
        test_one=args.test,
        dry_run=args.dry_run,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def _handle_decompose(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    client = ImageClient(settings, model_override=args.model)
    res = client.layer_decompose(args.image, prompt=args.prompt, size=args.size, out_dir=args.out_dir)
    artifacts = res.pop("artifacts", [])
    return {"model": client.endpoint.model, "artifacts": artifacts, "data": res}


def _handle_describe(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = describe_image(settings, args.image, prompt=args.prompt, model_override=args.model)
    return {"model": res["model"], "artifacts": [], "data": res}


def _handle_polish(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = portrait_polish(
        settings,
        image_path=args.image,
        mode=args.mode,
        size=args.size,
        out_dir=args.out_dir,
        max_attempts=args.attempts,
        tolerance=args.tolerance,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res["model"], "artifacts": artifacts, "data": res}


def _handle_superres(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = superres_image(
        settings,
        image_path=args.image,
        out_dir=args.out_dir,
        tile=args.tile,
        overlap=args.overlap,
        compute_unit=args.compute_unit,
        usm_amount=args.usm,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": "RealESRGAN-CoreML", "artifacts": artifacts, "data": res}


def _handle_resize(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = resize_images(
        images_dir=args.images_dir,
        out_dir=args.out_dir,
        specs=args.specs,
        pattern=args.pattern,
        recursive=args.recursive,
        dpi=args.dpi,
        quality=args.quality,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def _handle_contact_sheet(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = make_contact_sheet(
        images_dir=args.images_dir,
        output_path=args.output,
        pattern=args.pattern,
        recursive=args.recursive,
        cols=args.cols,
        cell_w=args.cell_w,
        cell_h=args.cell_h,
        pad=args.pad,
        label=args.label,
        font_size=args.font_size,
        quality=args.quality,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def register_image_commands(subparsers: argparse._SubParsersAction) -> None:
    p_img = subparsers.add_parser("image", help="Image generation, editing, transfer, decompose, polish, superres")
    sub = p_img.add_subparsers(dest="image_cmd", required=True)

    # generate
    p_gen = sub.add_parser("generate", help="Text-to-image, image-to-image, or multi-image fusion (Seedream 5.0)")
    p_gen.add_argument("--prompt", required=True, help="Image description or editing prompt")
    p_gen.add_argument("--image", action="append", default=None, help="Reference image path/URL (repeatable or comma-separated)")
    p_gen.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_gen.add_argument("--model", default=None, help="Override image model endpoint")
    p_gen.add_argument("--watermark", action="store_true")
    p_gen.add_argument("--output", "-o", default=None, help="Output file path")
    p_gen.set_defaults(handler=_handle_generate, command_name="image.generate")

    # edit
    p_edit = sub.add_parser("edit", help="Interactive coordinate/bbox/prompt image editing (Seedream 5.0)")
    p_edit.add_argument("--image", action="append", required=True, help="Input image path/URL (repeatable)")
    p_edit.add_argument("--prompt", default=None, help="Freeform or <point>/<bbox> edit prompt")
    p_edit.add_argument("--point", type=int, nargs=2, metavar=("X", "Y"), default=None)
    p_edit.add_argument("--bbox", type=int, nargs=4, metavar=("X1", "Y1", "X2", "Y2"), default=None)
    p_edit.add_argument("--action", default=None, help="Edit action for --point/--bbox")
    p_edit.add_argument("--width", type=int, default=None)
    p_edit.add_argument("--height", type=int, default=None)
    p_edit.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_edit.add_argument("--model", default=None)
    p_edit.add_argument("--output", "-o", default=None)
    p_edit.set_defaults(handler=_handle_edit, command_name="image.edit")

    # inpaint
    p_inp = sub.add_parser("inpaint", help="Local tile inpainting with feathered seamless blend (empty prompt removes object)")
    p_inp.add_argument("--image", required=True, help="Target image file path")
    p_inp.add_argument("--box", required=True, help="Box x,y,w,h (normalized 0..1 or pixels)")
    p_inp.add_argument("--prompt", default="", help="Redraw instruction; omit to remove object")
    p_inp.add_argument("--ref", action="append", default=None, help="Optional reference image(s)")
    p_inp.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_inp.add_argument("--output", "-o", default=None)
    p_inp.set_defaults(handler=_handle_inpaint, command_name="image.inpaint")

    # transfer
    p_tr = sub.add_parser("transfer", help="Controllable style or feature transfer from reference image(s) to target")
    p_tr.add_argument("--target", required=True, help="Base target image path/URL")
    p_tr.add_argument("--ref", action="append", required=True, help="Reference image path/URL (repeatable or comma-separated)")
    p_tr.add_argument("--mode", default="style", choices=["style", "feature"])
    p_tr.add_argument("--strength", type=int, default=75, help="Transfer intensity 1-100")
    p_tr.add_argument("--prompt", default="", help="Additional user guidance")
    p_tr.add_argument("--feedback", default="", help="Iterative refinement feedback")
    p_tr.add_argument("--describe", action="store_true", help="Pre-analyze references with Vision LLM for higher fidelity")
    p_tr.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_tr.add_argument("--output", "-o", default=None)
    p_tr.set_defaults(handler=_handle_transfer, command_name="image.transfer")

    # batch
    p_bat = sub.add_parser("batch", help="Batch style transfer & preset poster packs (30 styles + presets)")
    p_bat.add_argument("--refs-dir", required=True, help="Directory of reference images")
    p_bat.add_argument("--out-dir", default=None)
    p_bat.add_argument("--styles", default=None, help="Comma-separated style slugs")
    p_bat.add_argument("--styles-file", default=None, help="JSON file to add/override styles")
    p_bat.add_argument("--preset", default=None, help="Built-in preset name (e.g. aging-pixar, id-photo) or JSON path")
    p_bat.add_argument("--prompt-template", default=None)
    p_bat.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_bat.add_argument("--long-edge", type=int, default=1536)
    p_bat.add_argument("--workers", type=int, default=4)
    p_bat.add_argument("--recursive", action="store_true")
    p_bat.add_argument("--limit-refs", type=int, default=0)
    p_bat.add_argument("--test", action="store_true", help="Run only first task")
    p_bat.add_argument("--dry-run", action="store_true")
    p_bat.set_defaults(handler=_handle_batch, command_name="image.batch")

    # decompose
    p_dec = sub.add_parser("decompose", help="Decompose image into base + transparent PNG layers (Seedream 5.0)")
    p_dec.add_argument("--image", required=True)
    p_dec.add_argument("--prompt", default=None)
    p_dec.add_argument("--size", default=None, choices=VALID_IMAGE_SIZES)
    p_dec.add_argument("--model", default=None)
    p_dec.add_argument("--out-dir", default=None)
    p_dec.set_defaults(handler=_handle_decompose, command_name="image.decompose")

    # describe
    p_desc = sub.add_parser("describe", help="Analyze image style & subject using Vision LLM")
    p_desc.add_argument("--image", required=True)
    p_desc.add_argument("--prompt", default=None)
    p_desc.add_argument("--model", default=None)
    p_desc.set_defaults(handler=_handle_describe, command_name="image.describe")

    # polish
    p_pol = sub.add_parser("polish", help="Zero-crop portrait restoration / natural beautification")
    p_pol.add_argument("--image", required=True)
    p_pol.add_argument("--mode", default="beautify", choices=["beautify", "restore"])
    p_pol.add_argument("--size", default="2K", choices=VALID_IMAGE_SIZES)
    p_pol.add_argument("--attempts", type=int, default=3)
    p_pol.add_argument("--tolerance", type=float, default=0.05)
    p_pol.add_argument("--out-dir", default=None)
    p_pol.set_defaults(handler=_handle_polish, command_name="image.polish")

    # superres
    p_sr = sub.add_parser("superres", help="Deterministic 4x CoreML Real-ESRGAN super-resolution (no redraw)")
    p_sr.add_argument("--image", required=True)
    p_sr.add_argument("--out-dir", default=None)
    p_sr.add_argument("--tile", type=int, default=512)
    p_sr.add_argument("--overlap", type=int, default=64)
    p_sr.add_argument("--compute-unit", default="all", choices=["all", "cpu", "gpu", "ane"])
    p_sr.add_argument("--usm", type=float, default=0.15)
    p_sr.set_defaults(handler=_handle_superres, command_name="image.superres")

    # resize
    p_rs = sub.add_parser("resize", help="Resize images to standard ID photo sizes or custom WxH with DPI")
    p_rs.add_argument("--images-dir", required=True)
    p_rs.add_argument("--out-dir", default=None)
    p_rs.add_argument("--specs", default="一寸,二寸")
    p_rs.add_argument("--pattern", default="*.jpg")
    p_rs.add_argument("--recursive", action="store_true")
    p_rs.add_argument("--dpi", type=int, default=300)
    p_rs.add_argument("--quality", type=int, default=95)
    p_rs.set_defaults(handler=_handle_resize, command_name="image.resize")

    # contact-sheet
    p_cs = sub.add_parser("contact-sheet", help="Assemble a directory of images into a labeled grid overview")
    p_cs.add_argument("--images-dir", required=True)
    p_cs.add_argument("--output", "-o", default=None)
    p_cs.add_argument("--pattern", default="*.jpg")
    p_cs.add_argument("--recursive", action="store_true")
    p_cs.add_argument("--cols", type=int, default=5)
    p_cs.add_argument("--cell-w", type=int, default=360)
    p_cs.add_argument("--cell-h", type=int, default=640)
    p_cs.add_argument("--pad", type=int, default=12)
    p_cs.add_argument("--label", default="auto", choices=["auto", "none"])
    p_cs.add_argument("--font-size", type=int, default=20)
    p_cs.add_argument("--quality", type=int, default=88)
    p_cs.set_defaults(handler=_handle_contact_sheet, command_name="image.contact-sheet")
