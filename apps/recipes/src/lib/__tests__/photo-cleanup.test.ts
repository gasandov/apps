import { removePhotoOnceSaved } from '../photo-cleanup';

describe('removePhotoOnceSaved', () => {
  it('deletes the photo only after the save is confirmed', async () => {
    const removePhoto = jest.fn();
    let confirm: (saved: boolean) => void = () => undefined;
    const save = () => new Promise<boolean>((resolve) => (confirm = resolve));
    const done = removePhotoOnceSaved('photo:old', save, removePhoto);
    expect(removePhoto).not.toHaveBeenCalled();
    confirm(true);
    await done;
    expect(removePhoto).toHaveBeenCalledWith('photo:old');
  });

  it('keeps the photo when the save fails', async () => {
    const removePhoto = jest.fn();
    await removePhotoOnceSaved('photo:old', async () => false, removePhoto);
    expect(removePhoto).not.toHaveBeenCalled();
  });
});
