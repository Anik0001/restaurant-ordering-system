import { useCallback, useRef, useState } from 'react';
import Cropper from 'react-easy-crop';
import { ImagePlus, Trash2 } from 'lucide-react';
import type { StoredImage } from '@ro/shared-types';
import { Button, ConfirmDialog, Dialog, DialogContent, toast } from '@ro/shared-ui';
import { useAuth } from '../hooks/useAuth';
import { uploadToStaging } from '../services/upload';
import { errorMessage } from '../services/adminApi';
import { cropToWebp, validateImageFile, type PixelCrop } from '../utils/image';

interface Props {
  image: StoredImage | null;
  label: string;
  /** Called with the staging path after upload; must publish it through the backend. */
  onUploaded: (stagingPath: string) => Promise<unknown>;
  onRemove?: () => Promise<unknown>;
  aspect?: number;
}

/** Pick → crop/preview → compress → upload to staging → backend validates and publishes. */
export function ImageUploader({ image, label, onUploaded, onRemove, aspect = 4 / 3 }: Props) {
  const { session } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [pixels, setPixels] = useState<PixelCrop | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = validateImageFile(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    setSrc(URL.createObjectURL(file));
    setZoom(1);
    setCrop({ x: 0, y: 0 });
  };
  const onCropComplete = useCallback((_: unknown, p: PixelCrop) => setPixels(p), []);
  const close = () => {
    if (src) URL.revokeObjectURL(src);
    setSrc(null);
    if (input.current) input.current.value = '';
  };
  const save = async () => {
    if (!src || !pixels || !session) return;
    setBusy(true);
    try {
      const blob = await cropToWebp(src, pixels);
      const path = await uploadToStaging(session.user.uid, blob);
      await onUploaded(path);
      toast.success('Photo saved');
      close();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">{label}</div>
      <div className="flex items-center gap-3">
        <div className="flex h-24 w-32 items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {image ? (
            <img src={image.thumbnailUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImagePlus className="text-muted-foreground" />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            {image ? 'Replace photo' : 'Upload photo'}
          </Button>
          {image && onRemove ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
              <Trash2 /> Remove
            </Button>
          ) : null}
        </div>
      </div>
      <Dialog open={!!src} onOpenChange={(o) => !o && !busy && close()}>
        <DialogContent
          title="Crop photo"
          description="Drag to position and use the slider to zoom."
        >
          <div className="relative h-72 w-full overflow-hidden rounded-lg bg-black">
            {src ? (
              <Cropper
                image={src}
                crop={crop}
                zoom={zoom}
                aspect={aspect}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={onCropComplete}
              />
            ) : null}
          </div>
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            aria-label="Zoom"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy || !pixels}>
              {busy ? 'Uploading…' : 'Save photo'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove photo?"
        description="The photo will be removed from the customer menu."
        confirmLabel="Remove"
        destructive
        busy={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await onRemove?.();
            toast.success('Photo removed');
            setConfirmRemove(false);
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
