import React from "react";
import {
  ArrowLeftRight,
  Clapperboard,
  Crop,
  Download,
  FileImage,
  FileOutput,
  FileType2,
  Film,
  GitMerge,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  Plug,
  ScanLine,
  ScanText,
  Scissors,
  Sparkles,
  Split,
  Stamp,
  Upload,
  Volume2,
} from "lucide-react";
import type { NodeDefinition } from "./types";

interface NodeIconProps {
  name: NodeDefinition["iconName"];
  size?: number;
}

export const NodeIcon: React.FC<NodeIconProps> = ({ name, size = 14 }) => {
  const props = { size, strokeWidth: 1.65 };
  switch (name) {
    case "upload":
      return <Upload {...props} />;
    case "download":
      return <Download {...props} />;
    case "film":
      return <Film {...props} />;
    case "clapperboard":
      return <Clapperboard {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
    case "scissors":
      return <Scissors {...props} />;
    case "crop":
      return <Crop {...props} />;
    case "arrow-left-right":
      return <ArrowLeftRight {...props} />;
    case "git-merge":
      return <GitMerge {...props} />;
    case "volume":
      return <Volume2 {...props} />;
    case "file-type":
      return <FileType2 {...props} />;
    case "layers":
      return <Layers {...props} />;
    case "split":
      return <Split {...props} />;
    case "minimize":
      return <Minimize2 {...props} />;
    case "maximize":
      return <Maximize2 {...props} />;
    case "stamp":
      return <Stamp {...props} />;
    case "lock":
      return <Lock {...props} />;
    case "file-output":
      return <FileOutput {...props} />;
    case "image":
      return <FileImage {...props} />;
    case "scan-text":
      return <ScanText {...props} />;
    case "scan-line":
      return <ScanLine {...props} />;
    case "plug":
      return <Plug {...props} />;
  }
};
