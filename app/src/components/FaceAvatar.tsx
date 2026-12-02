import React, { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import FastImage from 'react-native-fast-image';
import Text from '../ui/Text';
import { initialsOf } from '../ui/Layout';
import { faceCropUrl } from '../api/photos';
import { useTokens, withAlpha } from '../theme';
import { authedSource } from '../api/session';

interface FaceAvatarProps {
  faceId: number | null;
  name?: string | null;
  size: number;
  /** Accent ring, e.g. for "you". */
  ring?: boolean;
}

/** Round face close-up from the server; initials (or "?" if unnamed) while loading or if it fails. */
function FaceAvatar({ faceId, name, size, ring }: FaceAvatarProps) {
  const t = useTokens();
  const [failed, setFailed] = useState(false);
  const showImage = faceId !== null && !failed;
  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: withAlpha(t.accent, 0.12),
        },
        ring ? { borderColor: t.accent } : styles.noRing,
      ]}
    >
      <Text variant={size >= 72 ? 'h2' : 'small'} weight="700" color={t.accent}>
        {name ? initialsOf(name) : '?'}
      </Text>
      {showImage ? (
        <FastImage
          source={authedSource(faceCropUrl(faceId!))}
          style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]}
          resizeMode={FastImage.resizeMode.cover}
          onError={() => setFailed(true)}
        />
      ) : null}
    </View>
  );
}

export default memo(FaceAvatar);

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 2 },
  noRing: { borderColor: 'transparent' },
});
