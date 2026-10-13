import { z } from "zod";
import { bool, color, comp, layerCommon, num, point, time, vec } from "../schemas.js";
import type { ToolDef } from "./registry.js";

const textStyle = {
  font: z.string().optional().describe("Font PostScript name (e.g. 'Arial-BoldMT') or family name (e.g. 'Arial'). See list_fonts."),
  font_size: num("Font size in pixels.").optional(),
  color: color("Text fill color.").optional(),
  stroke_color: color("Outline color.").optional(),
  stroke_width: num("Outline width in pixels (0 removes the outline).").optional(),
  justification: z.enum(["left", "center", "right", "justify"]).optional().describe("Paragraph alignment."),
  tracking: num("Letter spacing (AE tracking units, 0 = normal, 100 = wide).").optional(),
  leading: num("Line spacing in pixels.").optional(),
  all_caps: bool("Render in all caps.").optional(),
};

export { textStyle };

export const createTools: ToolDef[] = [
  {
    name: "create_composition",
    title: "Create a composition",
    category: "create",
    description:
      "Create a new composition and open it in the viewer. It becomes the default target for later calls. " +
      "Common sizes: 1920x1080 (HD), 3840x2160 (4K), 1080x1920 (vertical/stories), 1080x1080 (square).",
    input: {
      name: z.string().optional().describe("Composition name."),
      width: num("Width in pixels (default 1920).").optional(),
      height: num("Height in pixels (default 1080).").optional(),
      duration: time("Duration in seconds (default 10).").optional(),
      frame_rate: num("Frames per second (default 30).").optional(),
      pixel_aspect: num("Pixel aspect ratio (default 1).").optional(),
      bg_color: color("Background color (default black).").optional(),
      folder: z.string().optional().describe("Put it in this project folder (created if missing)."),
      open: bool("Open in the viewer (default true).").optional(),
    },
  },
  {
    name: "set_composition",
    title: "Change composition settings",
    category: "edit",
    description: "Change settings of a composition: name, size, duration, frame rate, background color, work area, motion blur switch, current time, or open it in the viewer.",
    input: {
      comp,
      name: z.string().optional().describe("New name."),
      width: num("Width in pixels.").optional(),
      height: num("Height in pixels.").optional(),
      duration: time("Duration in seconds.").optional(),
      frame_rate: num("Frames per second.").optional(),
      pixel_aspect: num("Pixel aspect ratio.").optional(),
      bg_color: color("Background color.").optional(),
      work_area_start: time("Work area start (seconds).").optional(),
      work_area_duration: time("Work area length (seconds).").optional(),
      motion_blur: bool("Enable the composition motion blur switch.").optional(),
      current_time: time("Move the time indicator to this time.").optional(),
      folder: z.string().optional().describe("Move into this project folder."),
      open_in_viewer: bool("Open/activate it in the viewer.").optional(),
    },
  },
  {
    name: "add_text_layer",
    title: "Add a text layer",
    category: "create",
    description:
      "Add a text layer. Defaults: white, 80 px, centered in the composition with its anchor at the text's visual center. " +
      "Use \\n for line breaks. Set box_size for wrapping paragraph text.",
    input: {
      text: z.string().describe("The text to display."),
      ...textStyle,
      box_size: vec("[width, height] of a paragraph text box (text wraps inside it).").optional(),
      center_anchor: bool("Put the anchor point at the text's center (default true) so position/scale/rotation act around the center.").optional(),
      ...layerCommon,
    },
  },
  {
    name: "add_shape_layer",
    title: "Add a shape layer",
    category: "create",
    description:
      "Add a vector shape layer: rectangle, ellipse, polygon, star, or a custom path. The shape is centered on the layer position (default: comp center). " +
      "Example: {shape: 'ellipse', size: [300, 300], fill_color: '#FF5500'}.",
    input: {
      shape: z.enum(["rectangle", "ellipse", "polygon", "star", "path"]).describe("Shape type."),
      size: vec("[width, height] in pixels (default [400, 400]). For polygon/star, width/2 is the radius.").optional(),
      fill_color: color("Fill color (default white). Use 'none' for no fill.").optional(),
      stroke_color: color("Stroke color. Setting it adds a 4 px stroke unless stroke_width is given.").optional(),
      stroke_width: num("Stroke width in pixels (0 = no stroke).").optional(),
      roundness: num("Corner roundness in pixels (rectangle, polygon, star).").optional(),
      points: num("Number of points/sides for star or polygon (default 5 / 6).").optional(),
      outer_radius: num("Outer radius for star/polygon (default size[0] / 2).").optional(),
      inner_radius: num("Inner radius for star (default 45% of outer).").optional(),
      path_points: z.array(z.array(z.number()).min(2).max(2)).optional().describe("For shape 'path': vertices [[x, y], ...] relative to the layer position."),
      closed: bool("For shape 'path': close the path (default true).").optional(),
      trim_paths: bool("Add a Trim Paths modifier (animate 'Trim End' 0 -> 100 with set_keyframes for a draw-on effect).").optional(),
      ...layerCommon,
    },
  },
  {
    name: "add_solid_layer",
    title: "Add a solid layer",
    category: "create",
    description: "Add a solid color layer (defaults to the composition size). Useful for backgrounds.",
    input: {
      color: color("Solid color (default gray).").optional(),
      width: num("Width in pixels (default: comp width).").optional(),
      height: num("Height in pixels (default: comp height).").optional(),
      ...layerCommon,
    },
  },
  {
    name: "add_null_layer",
    title: "Add a null object",
    category: "create",
    description: "Add an invisible null layer, typically used as a parent/controller for other layers.",
    input: { ...layerCommon },
  },
  {
    name: "add_adjustment_layer",
    title: "Add an adjustment layer",
    category: "create",
    description: "Add an adjustment layer. Effects applied to it affect every layer below it.",
    input: { ...layerCommon },
  },
  {
    name: "add_camera_layer",
    title: "Add a camera",
    category: "create",
    description: "Add a 3D camera. It only affects layers that have three_d enabled.",
    input: {
      comp,
      name: z.string().optional().describe("Camera name."),
      zoom: num("Camera zoom in pixels (larger = narrower field of view).").optional(),
      position: point("Camera position [x, y, z]. Default looks at the comp center from z = -zoom.").optional(),
      point_of_interest: point("Where the camera looks [x, y, z].").optional(),
      depth_of_field: bool("Enable depth of field.").optional(),
      focus_distance: num("Focus distance in pixels.").optional(),
      aperture: num("Aperture in pixels (bigger = more blur).").optional(),
      start_time: time().optional(),
      duration: time().optional(),
      parent: layerCommon.parent,
    },
  },
  {
    name: "add_light_layer",
    title: "Add a light",
    category: "create",
    description: "Add a light. It only affects 3D layers.",
    input: {
      comp,
      name: z.string().optional().describe("Light name."),
      light_type: z.enum(["point", "spot", "parallel", "ambient"]).optional().describe("Light type (default point)."),
      color: color("Light color.").optional(),
      intensity: num("Intensity in percent (default 100).").optional(),
      casts_shadows: bool("Cast shadows.").optional(),
      cone_angle: num("Cone angle for spot lights, in degrees.").optional(),
      position: point("Light position [x, y, z].").optional(),
      start_time: time().optional(),
      duration: time().optional(),
      parent: layerCommon.parent,
    },
  },
  {
    name: "import_file",
    title: "Import a file",
    category: "create",
    description:
      "Import a media file (video, image, audio, PSD/AI, image sequence, or .aep) into the project, optionally adding it to a composition as a layer.",
    input: {
      ...layerCommon,
      path: z.string().describe("Absolute path to the file."),
      name: z.string().optional().describe("Rename the project item (use layer_name for the layer)."),
      folder: z.string().optional().describe("Project folder to put it in."),
      import_as: z.enum(["footage", "composition", "composition_cropped_layers", "project"]).optional().describe("For layered files (PSD/AI): import as a composition."),
      sequence: bool("Import numbered images as one image sequence.").optional(),
      add_to_comp: bool("Also add it as a layer to `comp` (or the active composition).").optional(),
      fit: z.enum(["none", "fit", "fill", "stretch"]).optional().describe("When added to a comp: scale it to fit inside / fill / stretch to the frame."),
      layer_name: z.string().optional().describe("Name of the added layer."),
    },
  },
  {
    name: "add_project_item_to_comp",
    title: "Add a project item to a composition",
    category: "create",
    description: "Add an existing project item (footage or another composition, i.e. a precomp) to a composition as a new layer.",
    input: {
      item: z.union([z.string(), z.number()]).describe("Project item name or id (see get_project)."),
      fit: z.enum(["none", "fit", "fill", "stretch"]).optional().describe("Scale it to fit inside / fill / stretch to the frame."),
      ...layerCommon,
    },
  },
];
