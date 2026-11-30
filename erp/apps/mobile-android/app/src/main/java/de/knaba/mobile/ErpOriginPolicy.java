package de.knaba.mobile;

import java.net.URI;
import java.util.Locale;

/** Authoritative portable HTTPS-only origin validation for native company operations. */
public final class ErpOriginPolicy {
    private ErpOriginPolicy() {}
    /** A company login may open only a KNABA HTTPS origin delegated by discovery. */
    static String companyOrigin(String value) {
        String origin = origin(value);
        String host = URI.create(origin).getHost();
        if (!(host.equals("knaba.de") || host.endsWith(".knaba.de")))
            throw new IllegalArgumentException("INVALID_ORIGIN");
        return origin;
    }
    public static String origin(String value) {
        if (value == null || value.trim().isEmpty() || value.length() > 512) throw new IllegalArgumentException("INVALID_ORIGIN");
        try {
            URI uri = new URI(value.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null ||
                uri.getRawQuery() != null || uri.getRawFragment() != null ||
                !(uri.getRawPath() == null || uri.getRawPath().isEmpty() || uri.getRawPath().equals("/")) ||
                (uri.getPort() != -1 && uri.getPort() != 443)) throw new IllegalArgumentException("INVALID_ORIGIN");
            return "https://" + uri.getHost().toLowerCase(Locale.ROOT);
        } catch (java.net.URISyntaxException invalid) { throw new IllegalArgumentException("INVALID_ORIGIN", invalid); }
    }
}
