include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-v2crack
PKG_VERSION:=0.2.0-beta.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=wifitldev

LUCI_TITLE:=V2Crack VPN client for OpenWrt (Xray + sing-box)
LUCI_DEPENDS:=+luci-base +ucode +curl +ca-bundle +kmod-nft-tproxy +kmod-nft-bridge +kmod-tun
LUCI_PKGARCH:=all

define Package/luci-app-v2crack/conffiles
/etc/config/v2crack
/etc/v2crack/profiles.json
endef

define Package/luci-app-v2crack/install
	$(CP) ./rootfs/* $(1)/
	chmod +x $(1)/etc/init.d/v2crack
	chmod +x $(1)/etc/uci-defaults/99-v2crack
	chmod +x $(1)/usr/lib/v2crack/core.uc
	chmod +x $(1)/usr/lib/v2crack/firewall.sh
	chmod +x $(1)/usr/libexec/rpcd/v2crack
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
