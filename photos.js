// photos.js: shared photo helpers (used by Lost and Found and Reports). Photos are shrunk in the browser,
// uploaded to Supabase Storage, and shown through short-lived signed links.

// Resizes an image so its longest side is at most 1280px and returns it as a JPEG blob (smaller uploads).
function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
        const image = new Image();
        const url = URL.createObjectURL(file);

        image.onload = function () {
            const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(image.width * scale);
            canvas.height = Math.round(image.height * scale);
            canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);

            canvas.toBlob(function (blob) {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error("Could not process the photo."));
                }
            }, "image/jpeg", 0.82);
        };

        image.onerror = function () {
            URL.revokeObjectURL(url);
            reject(new Error("That file is not a photo this browser can read. Try a JPG or PNG."));
        };

        image.src = url;
    });
}

// Shrinks a photo and uploads it to a storage bucket under a random name. Returns the stored path.
async function uploadPhoto(bucket, file) {
    const blob = await shrinkImage(file);
    const path = crypto.randomUUID() + ".jpg";

    const { error } = await supabaseClient.storage.from(bucket).upload(path, blob, {
        contentType: "image/jpeg"
    });

    if (error) {
        throw new Error("Could not upload the photo. Please try again.");
    }

    return path;
}

// Turns stored photo paths into temporary signed links (buckets are private). Returns { path: url }.
async function signedPhotoUrls(bucket, paths) {
    const clean = paths.filter(Boolean);
    const urls = {};

    if (clean.length === 0) {
        return urls;
    }

    const { data } = await supabaseClient.storage.from(bucket).createSignedUrls(clean, 3600);

    (data || []).forEach(function (item) {
        if (item.signedUrl) {
            urls[item.path] = item.signedUrl;
        }
    });

    return urls;
}

// Thumbnail that opens the full photo in a new tab. big makes it larger.
function photoThumb(url, big) {
    if (!url) {
        return "";
    }

    return `<a href="${url}" target="_blank" rel="noopener"><img class="thumb${big ? " big" : ""}" src="${url}" alt="Photo"></a>`;
}