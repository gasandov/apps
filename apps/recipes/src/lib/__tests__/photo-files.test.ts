import {
  fitWithin,
  keptPhotoKey,
  needsKeeping,
  photoIdOf,
  photoOfKey,
  photoToDelete,
  thumbnailKey,
  photoToKeep,
} from '../photo-files';

describe('fitWithin', () => {
  it('shrinks a landscape photo to the longest side', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
  });

  it('shrinks a portrait photo to the longest side', () => {
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it('keeps a photo that already fits', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('never returns a side of zero', () => {
    expect(fitWithin(10000, 1, 1600)).toEqual({ width: 1600, height: 1 });
  });
});

describe('keptPhotoKey', () => {
  it('reads the key of a kept photo', () => {
    expect(keptPhotoKey('photo:3f2b.jpg')).toBe('3f2b.jpg');
  });

  it('rejects other URIs and an empty key', () => {
    expect(keptPhotoKey('photo:')).toBeUndefined();
    expect(keptPhotoKey('file:///cache/ImagePicker/3f2b.jpg')).toBeUndefined();
    expect(keptPhotoKey('blob:http://localhost/3f2b')).toBeUndefined();
    expect(keptPhotoKey('')).toBeUndefined();
  });

  it('reads a web key and a phone file name made from a UUID', () => {
    expect(keptPhotoKey('photo:0b6c2f4e-8a1d-4c3b-9f7e-2d5a6b8c9e01')).toBe(
      '0b6c2f4e-8a1d-4c3b-9f7e-2d5a6b8c9e01',
    );
    expect(keptPhotoKey('photo:0b6c2f4e-8a1d.jpg')).toBe('0b6c2f4e-8a1d.jpg');
  });

  it('rejects keys that could reach outside the photo folder', () => {
    expect(keptPhotoKey('photo:../store.db')).toBeUndefined();
    expect(keptPhotoKey('photo:sub/3f2b.jpg')).toBeUndefined();
    expect(keptPhotoKey('photo:/etc/passwd')).toBeUndefined();
  });
});

describe('needsKeeping', () => {
  it('keeps photos just picked', () => {
    expect(needsKeeping('file:///cache/ImagePicker/3f2b.jpg')).toBe(true);
    expect(needsKeeping('blob:http://localhost/3f2b')).toBe(true);
  });

  it('leaves kept photos, no photo and web links as they are', () => {
    expect(needsKeeping('photo:3f2b.jpg')).toBe(false);
    expect(needsKeeping('')).toBe(false);
    expect(needsKeeping('https://example.com/tacos.jpg')).toBe(false);
  });
});

describe('photoToDelete', () => {
  it('deletes a kept photo that was replaced or removed', () => {
    expect(photoToDelete('photo:old.jpg', 'photo:new.jpg')).toBe('photo:old.jpg');
    expect(photoToDelete('photo:old.jpg', '')).toBe('photo:old.jpg');
  });

  it('deletes nothing when the photo stays or was never kept', () => {
    expect(photoToDelete('photo:same.jpg', 'photo:same.jpg')).toBeUndefined();
    expect(photoToDelete('', 'photo:new.jpg')).toBeUndefined();
    expect(photoToDelete('https://example.com/tacos.jpg', '')).toBeUndefined();
  });
});

describe('thumbnailKey', () => {
  it('names a phone thumbnail next to its photo, keeping the extension', () => {
    expect(thumbnailKey('3f2b.jpg')).toBe('3f2b.thumb.jpg');
  });

  it('names a web thumbnail after its photo key', () => {
    expect(thumbnailKey('3f2b')).toBe('3f2b.thumb');
  });
});

describe('photoToKeep', () => {
  const shown = 'blob:shown';

  it('is the photo itself while a recipe uses it, or if it was never kept here', () => {
    expect(photoToKeep('photo:a', { isUsed: true, shown })).toBe('photo:a');
    expect(photoToKeep('blob:picked', { isUsed: false, shown })).toBe('blob:picked');
    expect(photoToKeep('https://a.b/c.jpg', { isUsed: false, shown })).toBe('https://a.b/c.jpg');
    expect(photoToKeep('', { isUsed: false, shown })).toBe('');
  });

  it('is the shown copy once another tab may have deleted the photo', () => {
    expect(photoToKeep('photo:a', { isUsed: false, shown })).toBe(shown);
    expect(photoToKeep('photo:a', { isUsed: false, shown: '' })).toBe('photo:a');
    expect(photoToKeep('photo:a', { isUsed: false, shown: undefined })).toBe('photo:a');
  });
});

it('knows the id of a kept photo on phones and on web, and of nothing else', () => {
  const id = '3f2b0c1d-0000-4000-8000-00000000000a';
  expect(photoIdOf(`photo:${id}`)).toBe(id);
  expect(photoIdOf(`photo:${id}.jpg`)).toBe(id);
  for (const uri of ['', 'photo:3f2b', `photo:${id}.thumb`, `https://a.b/${id}`, `photo:x${id}`]) {
    expect(photoIdOf(uri)).toBeUndefined();
  }
});

describe('photoOfKey', () => {
  const ID = '3f2b8a10-1111-4111-8111-111111111111';

  it('tells the two files of a photo, as phones and browsers call them', () => {
    for (const key of [ID, `${ID}.jpg`]) {
      expect(photoOfKey(key)).toEqual({ photoId: ID, size: 'full' });
      expect(photoOfKey(thumbnailKey(key))).toEqual({ photoId: ID, size: 'thumbnail' });
    }
  });

  it('knows nothing of other files', () => {
    for (const key of ['', '.DS_Store', 'photo', `${ID}.png`, `${ID}.thumb.png`, `x${ID}`]) {
      expect(photoOfKey(key)).toBeUndefined();
    }
  });
});
