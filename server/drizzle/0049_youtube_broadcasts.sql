-- Sets can have a live created for them on YouTube, a broadcast, which becomes their video once it has started (#651), and
-- none has one yet. It only adds a column that can be null, which older images ignore, so they keep working once it's
-- applied.
--
-- With such an image, a broadcast that starts doesn't become its set's video, and a set given a video by hand keeps its
-- broadcast too. A newer one then makes up for both, at its first read of YouTube once the broadcast has started.
ALTER TABLE "sets" ADD COLUMN "youtube_broadcast_id" text;
