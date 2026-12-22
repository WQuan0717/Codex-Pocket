package top.wquan0717.codexpocket;

import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.EnumMap;
import java.util.Map;

final class QrReader {
    private QrReader(){}
    static String read(LuminanceSource pixels) throws ReaderException {
        Map<DecodeHintType,Object> hints=new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.TRY_HARDER,Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET,"UTF-8");
        BinaryBitmap image=new BinaryBitmap(new HybridBinarizer(pixels));
        QRCodeReader reader=new QRCodeReader();
        try {
            return reader.decode(image,hints).getText();
        } catch(ReaderException first) {
            // A clean, square code can be sampled directly if finder detection fails.
            hints.put(DecodeHintType.PURE_BARCODE,Boolean.TRUE);
            return reader.decode(image,hints).getText();
        }
    }
}
