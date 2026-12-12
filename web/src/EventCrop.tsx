import { useEffect, useState } from "react";
import { fetchAuthenticatedCropUrl } from "./api";
import { SafetyEvent } from "./types";

interface EventCropProps {
token: string;
event: SafetyEvent;
}

export function EventCrop({ token, event }: EventCropProps) {
const [objectUrl, setObjectUrl] = useState<string | null>(null);
const [failed, setFailed] = useState(false);

useEffect(() => {
let active = true;
let createdUrl: string | null = null;
setFailed(false);
setObjectUrl(null);

fetchAuthenticatedCropUrl(token, event)
  .then((url) => {
    if (!active) {
      if (url) URL.revokeObjectURL(url);
      return;
    }
    if (url) {
      createdUrl = url;
      setObjectUrl(url);
    } else {
      setFailed(true);
    }
  })
  .catch(() => {
    if (active) setFailed(true);
  });

return () => {
  active = false;
  if (createdUrl) URL.revokeObjectURL(createdUrl);
};
}, [token, event.id, event.image_url, event.crop_url]);

if (failed) {
return <span className="crop-fallback">Crop unavailable</span>;
}
if (!objectUrl) {
return <span className="crop-fallback">Loading crop...</span>;
}
return <img className="event-crop" src={objectUrl} alt={`Event ${event.id} crop`} />;
}